// End-to-end «تأخرت» (#35): the real server with the synthetic provider fixture, called
// through the app's live source, using the screen's own model functions and a fixed clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {fixtureFetch} from '../server/device-fixture.mjs';
import api from '../mobile/ui/api-source.cjs';
import lm from '../mobile/ui/late-model.cjs';
import places from '../mobile/place-selection.cjs';
import {assertSchema} from './contract-response-check.mjs';

const token = 'ui-running-late-token-0123456789';
const NOW = Date.parse('2026-12-05T10:00:00Z');// fixture day: 08:30–13:00 Etc/UTC, now 10:00

async function boot(t) {
  const store = openStore(':memory:');
  const server = createServer({store, token, env: {GOOGLE_MAPS_API_KEY: 'synthetic-key-not-valid'}, fetcher: fixtureFetch, planningClock: () => NOW});
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { await new Promise(r => server.close(r)); store.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

async function pick(src, label) {
  // Result freshness is checked against the real clock, as in the app.
  const found = places.candidates(await src.post('/places/preview', places.placeQuery(label, 'Synthetic city')));
  return {pick: places.selectPlace(found, found.places[0].placeId), name: found.places[0].name};
}

test('live: running late re-plans only the rest of today and keeps the fixed appointment', async t => {
  const base = await boot(t);
  const src = api.createApiSource({base, token});
  const created = await src.post('/trips', lm.active.fixtureActiveTrip(NOW));
  const tripId = created.trip.id;
  const model = await src.get(`/trips/${tripId}/model`);
  const day = model.days.find(d => d.date === '2026-12-05');
  const template = await src.get(`/trips/${tripId}/active-replan?dayId=${day.id}`);
  assertSchema('ActiveReplanTemplate', template);

  let form = lm.active.initializeActive(template, day, NOW);
  const history = lm.historyOptions(template, NOW);
  assert.deepEqual(history.map(h => h.label), ['لم ننهِ شيئًا بعد', 'أنهينا حتى «زيارة سابقة اصطناعية»'], 'only visits that already ended');
  form = lm.active.changeHistory(template, form, 1, NOW);
  assert.ok(lm.readyOptions(day, NOW).some(o => o.value === '10:15'));
  form = {...form, ready: '10:15'};

  const here = await pick(src, 'fixture-station');
  form = {...form, currentId: here.pick.placeId, capturedAt: new Date(NOW).toISOString()};
  const chosen = {};
  for (const row of lm.stopsView(template, form, chosen)) {
    const p = await pick(src, row.label);
    form = {...form, stops: {...form.stops, [row.key]: {...p.pick, mode: 'walk'}}};
    chosen[row.key] = {label: row.label, placeId: p.pick.placeId, name: p.name};
  }
  const rows = lm.stopsView(template, form, chosen);
  assert.deepEqual(rows.map(r => [r.key, r.locked]), [['fixture-flex', false], ['fixture-fixed', true], ['$return', true]]);
  assert.ok(rows.every(r => r.chosen && r.mode === 'walk'));

  const body = lm.active.buildActive(template, day, form, NOW);
  const result = await src.post(`/trips/${tripId}/active-replan`, body);
  const view = lm.resultView(result, template);
  assert.equal(view.state, 'ready', JSON.stringify(view));
  assert.deepEqual(view.changes, ['«فعالية مرنة اصطناعية» من 10:10 إلى 10:25'], 'only the flexible visit shifts');
  assertSchema('ActiveReplanReady', result);
  assert.ok(view.legs.length >= 2 && view.legs.every(l => /مشي، تصل \d\d:\d\d/.test(l)));
  const saved = await src.post(`/trips/${tripId}/active-approve`, lm.active.activeApproval(template, result, true, NOW));
  assertSchema('ActiveReplanSaved', saved);
  const after = saved.trip.days[0].activities;
  assert.equal(after.find(a => a.id === 'fixture-fixed').start, 670, 'fixed appointment did not move');
  assert.equal(after.find(a => a.id === 'fixture-done').completed, true);
  assert.equal(JSON.stringify(saved.trip).includes('fixture-station'), false, 'current place is not stored');
  await assert.rejects(src.post(`/trips/${tripId}/active-approve`, lm.active.activeApproval(template, result, true, NOW)), e => e.status >= 400 && /[؀-ۿ]/.test(lm.lateError(e)));
});

test('late model: Arabic errors and blocked options', () => {
  assert.match(lm.lateError({code: 'ACTIVE_PROTECTED_ARRIVAL_CONFLICT'}), /موعدًا محميًا/);
  assert.match(lm.lateError({offline: true}), /لا اتصال/);
  const v = lm.resultView({status: 'active_replan_blocked', issues: [{code: 'ACTIVE_WINDOW_CONFLICT'}], options: [{kind: 'review_skip', activityId: 'x', title: 'فعالية', requiresNewRouteReview: true}], note: ''}, {activities: []});
  assert.deepEqual([v.state, v.issues[0], v.skips[0].label], ['blocked', 'لا يتسع نشاط ضمن ساعات توفره بعد التأخير.', 'تجاوز «فعالية» وأعد الحساب']);
});

test('device-test server: blocked optional routes do not stop the shell from loading', () => {
  // The absent-route rule moved to shell-load.cjs (#411); the shell loads its sections through it.
  const shell = readFileSync(new URL('../mobile/ui/AppShell.js', import.meta.url), 'utf8');
  assert.ok(shell.includes('sl.loadOptional('));
  const sl = createRequire(import.meta.url)('../mobile/ui/shell-load.cjs');
  assert.equal(sl.isAbsent({status: 403, code: 'FIXTURE_OPERATION_BLOCKED'}), true);
});
