import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import pm from '../mobile/ui/prefs-model.cjs';
import api from '../mobile/ui/api-source.cjs';

const base = {revision: 3, pace: 'relaxed', maxWalkKm: 5, travelers: {adults: 2, children: 2}, spendLevel: 'moderate', interests: ['history'], halalOnly: true, prayerAware: null, excludedPlaceIds: ['p-1']};

test('payload always has exactly the contract fields (server rejects extras)', () => {
  const p = pm.toPayload({...base, available: true, extra: 1});
  assert.deepEqual(Object.keys(p).sort(), [...pm.FIELDS].sort());
  assert.deepEqual(Object.keys(pm.toPayload(null)).sort(), [...pm.FIELDS].sort());
  assert.equal(pm.toPayload(null).revision, 0);
});

test('edits are clamped, normalised and keep the revision for CAS', () => {
  assert.equal(pm.applyEdit(base, 'pace', 'intense').pace, 'intense');
  assert.equal(pm.applyEdit(base, 'pace', 'turbo').pace, null);
  assert.equal(pm.applyEdit(base, 'maxWalkKm', 99).maxWalkKm, 30);
  assert.equal(pm.applyEdit(base, 'maxWalkKm', 4.3).maxWalkKm, 4.5);
  assert.deepEqual(pm.applyEdit(base, 'travelers', {adults: 0, children: 3}).travelers, {adults: 1, children: 3});
  assert.equal(pm.applyEdit(base, 'travelers', null).travelers, null);
  assert.deepEqual(pm.applyEdit(base, 'interests', ['food', 'food', 'unknown', 'sport']).interests, ['food', 'sport']);
  assert.equal(pm.applyEdit(base, 'halalOnly', false).halalOnly, false);
  assert.equal(pm.applyEdit(base, 'pace', 'moderate').revision, 3);
  assert.throws(() => pm.applyEdit(base, 'revision', 9));
});

test('editors exist for every editable Account row', () => {
  for (const id of ['pace', 'walk', 'travelers', 'spend', 'interests']) assert.ok(pm.editorFor(id), id);
  assert.equal(pm.editorFor('walk').field, 'maxWalkKm');
  assert.equal(pm.editorFor('passports'), null);
});

test('save errors: 409 reloads, others explain', () => {
  assert.equal(pm.saveError({status: 409}).reload, true);
  assert.match(pm.saveError({status: 400}).message, /غير مقبولة/);
  assert.match(pm.saveError({offline: true}).message, /لا اتصال/);
});

test('live: save, conflict and reload against the real server (runs once core ships /me/preferences)', async t => {
  const token = 'ui-preferences-token-0123456789ab';
  const store = openStore(':memory:');
  const server = createServer({store, token, env: {}});
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { await new Promise(r => server.close(r)); store.close(); });
  const src = api.createApiSource({base: `http://127.0.0.1:${server.address().port}`, token});
  let current;
  try { current = await src.get('/me/preferences'); } catch (e) {
    if (e.status === 404 || e.status === 405) return t.skip('/me/preferences not served on this branch yet');
    throw e;
  }
  const saved = await src.put('/me/preferences', pm.applyEdit(current, 'pace', 'moderate'));
  assert.equal(saved.pace, 'moderate');
  assert.equal(saved.revision, current.revision + 1);
  await assert.rejects(src.put('/me/preferences', pm.applyEdit(current, 'pace', 'intense')), e => e.status === 409 && pm.saveError(e).reload);
  const fresh = await src.get('/me/preferences');
  const again = await src.put('/me/preferences', pm.applyEdit(fresh, 'interests', ['history', 'food']));
  assert.deepEqual(again.interests.sort(), ['food', 'history']);
});
