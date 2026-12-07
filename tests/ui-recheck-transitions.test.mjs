import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import rcm from '../mobile/ui/recheck-model.cjs';
import prc from '../mobile/ui/preview-recheck.cjs';
import pe from '../mobile/ui/preview-edits.cjs';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {assertSchema} from './contract-response-check.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const model = JSON.parse(read('contracts/examples/current/trip-model.json'));

test('offered only for a day ahead with a real transition, never for a past or under-way day', () => {
  assert.equal(rcm.recheckable(model, 'd2', '2026-12-01'), true);
  assert.equal(rcm.recheckable(model, 'd2', '2026-12-20'), true, 'today, nothing done yet');
  assert.equal(rcm.recheckable(model, 'd2', '2026-12-21'), false, 'past day');
  assert.equal(rcm.recheckable(model, 'missing', '2026-12-01'), false);
  const done = structuredClone(model);
  done.days[1].items.find(i => i.kind !== 'transition').completed = true;
  assert.equal(rcm.recheckable(done, 'd2', '2026-12-20'), false, 'under way: «تأخرت» re-plans instead');
  const resumed = structuredClone(model);
  resumed.days[1].activeResume = {departure: 600, afterActivityId: null, originStored: false};
  assert.equal(rcm.recheckable(resumed, 'd2', '2026-12-20'), false);
  const sameOnly = structuredClone(model);
  sameOnly.days[1].items = sameOnly.days[1].items.map(i => i.kind === 'transition' ? {...i, status: 'same_label_identity_unchecked'} : i);
  assert.equal(rcm.recheckable(sameOnly, 'd2', '2026-12-01'), false, 'nothing to travel');
});

test('the request is the contract no-op edit: a delay of 0 minutes on that day', () => {
  const body = rcm.recheckRequest(model, 'd2');
  assert.deepEqual(body, {kind: 'delay', day: 'd2', minutes: 0});
  const edit = read('contracts/openapi.yaml').split('    Edit:\n')[1].split('    BookingInput:')[0];
  assert.match(edit, /const: "delay"[\s\S]*?minimum: 0/, 'the Edit contract allows a 0-minute delay');
  assert.throws(() => rcm.recheckRequest(model, 'nope'), /غير موجود/);
});

test('real server: the no-op proposal moves nothing and asks for a route review of that day only', async () => {
  const date = '2027-01-02';
  const trip = {id: 'trip', revision: 1, routes: [], days: [
    {id: 'd1', date, zone: 'Europe/Madrid', startPlace: 'Base', endPlace: 'Base', start: 540, end: 1080, mode: 'walk', activities: [
      {id: 'a', title: 'Museum', place: 'Museum', start: 600, duration: 60},
      {id: 'b', title: 'Park', place: 'Park', start: 720, duration: 60, fixed: true}]},
    {id: 'd2', date: '2027-01-03', zone: 'Europe/Madrid', startPlace: 'Base', endPlace: 'Base', start: 540, end: 1080, mode: 'walk', activities: []}]};
  const db = openStore(':memory:');
  db.create(trip);
  const token = 'test-recheck-token-1234', server = createServer({store: db, token, env: {}});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const root = `http://127.0.0.1:${server.address().port}/trips/trip`;
    const res = await fetch(root + '/proposals', {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token}, body: JSON.stringify({kind: 'delay', day: 'd1', minutes: 0})});
    assert.equal(res.status, 201);
    const p = await res.json();
    assert.equal(typeof p.id, 'string');
    assert.equal(p.baseRevision, 1);
    assertSchema('Trip', p.next);
    assert.deepEqual(p.next.days, trip.days, 'nothing in the trip changes');
    assert.deepEqual(p.affected, ['d1']);
    const shown = {days: [{id: 'd1', items: [{kind: 'activity', activityId: 'a', title: 'Museum', start: 600}, {kind: 'activity', activityId: 'b', title: 'Park', start: 720}]}]};
    assert.deepEqual(rcm.moved(shown, 'd1', p), []);
    const tpl = await (await fetch(`${root}/proposals/${p.id}/route-review`, {headers: {Authorization: 'Bearer ' + token}})).json();
    assertSchema('RouteReviewTemplate', tpl);
    assert.deepEqual(tpl.days.map(d => d.dayId), ['d1']);
    assert.equal(db.get('trip').revision, 1, 'no write before route-approve');
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});

test('a re-check that would move an activity is stopped and names it', () => {
  const shown = {days: [{id: 'd1', items: [{kind: 'activity', activityId: 'a', title: 'Museum', start: 600}]}]};
  const titles = rcm.moved(shown, 'd1', {next: {days: [{id: 'd1', activities: [{id: 'a', start: 630}]}]}});
  assert.deepEqual(titles, ['Museum']);
  assert.match(rcm.TEXT.moved(titles), /«Museum»/);
  assert.deepEqual(rcm.moved(shown, 'd1', {next: {days: []}}), []);
});

test('preview mirrors the no-op proposal and the same route review', () => {
  const m = structuredClone(model), dayId = 'd2';
  const r = prc.propose(m, pe.seedSaved(m), rcm.recheckRequest(m, dayId), 1);
  assertSchema('Trip', r.result.next);
  assert.deepEqual(rcm.moved(m, dayId, r.result), []);
  assert.deepEqual(r.stored.next, m, 'the preview trip is unchanged');
  assertSchema('RouteReviewTemplate', r.stored.tpl);
  assert.deepEqual(r.stored.tpl.days.map(d => d.dayId), [dayId]);
  assert.throws(() => prc.propose(m, {}, {kind: 'delay', day: dayId, minutes: 30}, 2), {status: 422});
  assert.match(read('mobile/ui/contract-mock.js'), /if\(path==='\/trips\/trip-ist\/proposals'\)return recheckProposal\(state,body\)/);
});

test('screens: the day offers the button with a hint; the flow starts at the route review and never moves activities', () => {
  const day = read('mobile/ui/screens/DayScreen.js'), flow = read('mobile/ui/screens/EditFlow.js'), shell = read('mobile/ui/AppShell.js');
  assert.match(day, /onRecheck&&<Button variant="outline" title=\{rcm\.TEXT\.button\} accessibilityHint=\{rcm\.TEXT\.hint\}/);
  assert.match(flow, /recheck:'loading'/);
  assert.match(flow, /rm\.moved\(model,activity\.dayId,p\)/);
  assert.match(shell, /propose:body=>source\.post\(`\/trips\/\$\{tripId\}\/proposals`,body\)/);
  assert.match(shell, /!offline&&recheckDay/);
});
