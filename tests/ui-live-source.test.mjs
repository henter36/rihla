// End-to-end: the real server + the UI's live source + the view models.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import api from '../mobile/ui/api-source.cjs';
import vm from '../mobile/ui/view-models.cjs';
import nav from '../mobile/ui/nav-policy.cjs';
import dm from '../mobile/ui/day-model.cjs';

const token = 'ui-live-source-token-0123456789';
async function boot(t, clock) {
  const store = openStore(':memory:');
  const server = createServer({store, token, env: {}, planningClock: clock});
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { await new Promise(r => server.close(r)); store.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}
const day = (id, date, acts) => ({id, date, zone: 'Europe/Istanbul', startPlace: 'الفندق', endPlace: 'الفندق', start: 540, end: 1110, mode: 'walk', activities: acts});

test('live: Trips, Now and the day program render from the real endpoints', async t => {
  const base = await boot(t, () => Date.parse('2026-12-04T09:00:00Z'));
  const src = api.createApiSource({base, token});
  const raw = await fetch(base + '/trips', {method: 'POST', headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: JSON.stringify({destination: 'إسطنبول', days: [day('d1', '2026-12-19', [{id: 'a1', title: 'آيا صوفيا', place: 'آيا صوفيا', start: 600, duration: 90}]), day('d2', '2026-12-20', [])]})});
  assert.equal(raw.status, 201);

  const trips = await src.get('/me/trips');
  const focus = nav.focusTrip(trips.trips);
  assert.equal(focus.phase, 'before');
  const [actions, now] = await Promise.all([src.get(`/trips/${focus.id}/actions`), src.get(`/trips/${focus.id}/now`)]);
  const tv = vm.tripsView({trips, actions, today: '2026-12-04'});
  assert.equal(tv.focus.title, 'إسطنبول');
  assert.equal(tv.focus.countdown, 'بعد 15 يومًا');
  assert.equal(tv.badge, tv.actions.length ? String(tv.actions.length) : null);
  assert.deepEqual(tv.warnings, [], 'summary actionCount matches the actions list');
  assert.equal(nav.initialDestination(focus.phase), 'trips');

  const nv = vm.nowView({now, trip: focus});
  assert.equal(nv.mode, 'before');
  assert.equal(nv.countdownNumber, 15);

  const model = await src.get(`/trips/${focus.id}/model`);
  const dv = dm.dayProgramView({model, today: '2026-12-04'});
  assert.equal(dv.dayId, 'd1');
  assert.ok(dv.items.some(i => i.title === 'آيا صوفيا'));
  assert.doesNotMatch(JSON.stringify([tv, nv, dv]), /\d{4}-\d{2}-\d{2}/);
});

test('live: unserved paths surface a 404 status, bad token an Arabic 401', async t => {
  const base = await boot(t, () => Date.now());
  const src = api.createApiSource({base, token});
  // A path no contract version serves: independent of which proposed endpoints core has shipped.
  await assert.rejects(src.get('/me/never-served-by-contract'), e => e.status === 404 || e.status === 405);
  await assert.rejects(api.createApiSource({base, token: 'wrong-token-0123456789abcd'}).get('/me/trips'), e => e.status === 401 && /[؀-ۿ]/.test(e.message));
});

test('live: unreachable server is reported as offline', async () => {
  await assert.rejects(api.createApiSource({base: 'http://127.0.0.1:9', token}).get('/me/trips'), e => e.offline === true && e.status === 0);
});

test('localToday uses the device calendar date', () => {
  assert.equal(api.localToday(new Date(2026, 11, 5, 0, 30)), '2026-12-05');
});

test('account view without preferences or inbox from the server', () => {
  const v = vm.accountView({preferences: null, inbox: null});
  assert.equal(v.available, false);
  assert.equal(v.inbox, null);
  assert.ok(v.preferences.every(p => typeof p.value === 'string'));
});
