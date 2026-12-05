import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import om from '../mobile/ui/offline-model.cjs';

const model = JSON.parse(readFileSync(new URL('../contracts/examples/current/trip-model.json', import.meta.url), 'utf8'));
const NOW = Date.parse('2026-12-20T09:00:00Z');

test('snapshot keeps the program and only the minimum booking fields', () => {
  const rich = structuredClone(model);
  rich.bookings = rich.bookings.map(b => ({...b, passportNumber: 'X1', attachment: 'pdf', rawEmail: 'body'}));
  const snap = om.buildSnapshot({trips: {trips: []}, models: {'trip-ist': rich}, savedAt: NOW});
  const stored = snap.data.models['trip-ist'];
  assert.deepEqual(stored.days, model.days, 'program kept as approved');
  for (const b of stored.bookings) {
    assert.deepEqual(Object.keys(b).sort(), ['dayId', 'duration', 'id', 'provider', 'reference', 'start', 'status', 'title']);
  }
  assert.doesNotMatch(JSON.stringify(snap), /passport|attachment|rawEmail/);
});

test('round trip and rejection of foreign or corrupt data', () => {
  const snap = om.buildSnapshot({trips: {trips: [{id: 't'}]}, savedAt: NOW});
  assert.deepEqual(om.readSnapshot(JSON.stringify(snap)).data.trips.trips[0].id, 't');
  assert.equal(om.readSnapshot('{not json'), null);
  assert.equal(om.readSnapshot(JSON.stringify({...snap, version: 99})), null);
  assert.equal(om.readSnapshot(JSON.stringify({version: 1})), null);
});

test('freshness reads in Arabic', () => {
  assert.equal(om.freshness(NOW - 20_000, NOW), 'آخر مزامنة الآن');
  assert.equal(om.freshness(NOW - 2 * 60_000, NOW), 'آخر مزامنة منذ دقيقتين');
  assert.equal(om.freshness(NOW - 3 * 3_600_000, NOW), 'آخر مزامنة منذ 3 ساعات');
  assert.equal(om.freshness(NOW - 15 * 86_400_000, NOW), 'آخر مزامنة منذ 15 يومًا');
});

test('the shell blocks every mutation while offline', () => {
  const shell = readFileSync(new URL('../mobile/ui/AppShell.js', import.meta.url), 'utf8');
  for (const fn of ['savePreference', 'openPlacement', 'openEditor']) {
    const body = shell.slice(shell.indexOf(`const ${fn}=`), shell.indexOf(`const ${fn}=`) + 200);
    assert.match(body, /if\(offline\)/, `${fn} must refuse offline`);
  }
  assert.match(shell, /store\?\.clear\(\);onExit\(\)/, 'leaving the account clears the local copy');
});
