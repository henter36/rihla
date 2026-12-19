// Repeatable check for the Claude #603 L0 prototype. Reads the state model from the HTML itself.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const html = fs.readFileSync(path.join(__dirname, 'claude-603-live-web-and-saved-edit.html'), 'utf8');
const code = html.match(/<script id="model">([\s\S]*?)<\/script>/)[1];
const sandbox = {module: {exports: {}}};
vm.runInNewContext(code, sandbox);
const m = sandbox.module.exports;
let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log('PASS', name); };

check('missing operator host blocks before any provider call', () => {
  const s = m.liveSend({...m.newLive(), host: false});
  assert.equal(s.message, 'blocked_env');
  assert.equal(s.providerCalls, 0);
  assert.equal(s.claim, null);
});
check('a request that differs from the authorized case is blocked before any call', () => {
  const s = m.liveSend({...m.newLive(), input: {...m.AUTHORIZED, adults: 3}});
  assert.equal(s.message, 'blocked_mismatch');
  assert.equal(s.providerCalls, 0);
});
check('one authorized send makes one provider call and a conditional draft', () => {
  const s = m.liveSend(m.newLive());
  assert.equal(s.providerCalls, 1);
  assert.equal(s.phase, 'draft');
  assert.equal(s.source, 'live');
});
check('a lost reply reads the same claim and never resends', () => {
  let s = m.liveSend({...m.newLive(), outcome: 'lost'});
  assert.equal(s.phase, 'verify');
  s = m.liveSend(s);                  // pressing again while verifying does nothing
  assert.equal(s.providerCalls, 1);
  s = m.liveRead(s);
  assert.equal(s.phase, 'draft');
  assert.equal(s.providerCalls, 1);
});
check('an unknown outcome stays read-only; a new page with the claim replays, it does not call', () => {
  let s = m.liveSend({...m.newLive(), outcome: 'unknown'});
  s = m.liveRead(s);
  assert.equal(s.phase, 'verify');
  assert.equal(s.providerCalls, 1);
  const again = m.liveSend({...m.newLive(), claim: {status: 'reported'}, providerCalls: 1});
  assert.equal(again.providerCalls, 1);
  assert.equal(again.source, 'replay');
});
check('save is written once; a lost 201 is verified by reading, and the trip appears once after reload', () => {
  let s = m.liveSave(m.liveSend({...m.newLive(), saveOutcome: 'lost'}));
  assert.equal(s.phase, 'verifySave');
  s = m.liveSave({...s, phase: 'draft'}); // a second save press finds the saved trip
  assert.equal(s.saveCalls, 1);
  s = m.liveVerifySave(s);
  assert.equal(s.phase, 'saved');
  s = m.liveReload(s);
  assert.equal(s.trips.length, 1);
  assert.equal(s.trips[0].content, 'reviewed');
});
check('a flexible visit moved too late for the fixed appointment is rejected before saving', () => {
  const p = m.previewEdit(m.baseTrip(), 'park', '11:15');
  assert.equal(p.ok, false);
  assert.equal(p.code, 'LATE_FOR_FIXED');
  assert.equal(p.arrive, '12:45');
  const r = m.saveEdit({trip: m.baseTrip(), writes: 0}, p);
  assert.equal(r.store.writes, 0);
});
check('a visit that would start before the flight lands is rejected', () => {
  assert.equal(m.previewEdit(m.baseTrip(), 'park', '09:00').code, 'OVERLAPS_PREVIOUS');
});
check('fixed items cannot be edited', () => {
  assert.equal(m.previewEdit(m.baseTrip(), 'museum', '13:00').code, 'NOT_EDITABLE');
});
check('a valid edit changes one item, raises the revision once, and leaves everything else equal', () => {
  const before = m.baseTrip();
  const p = m.previewEdit(before, 'park', '11:00');
  assert.equal(p.ok, true);
  assert.equal(p.arrive, '12:30');
  const {store, result} = m.saveEdit({trip: before, writes: 0}, p);
  assert.equal(result.code, 'SAVED');
  assert.equal(store.trip.revision, before.revision + 1);
  assert.equal(store.writes, 1);
  const park = store.trip.days[0].items.find(i => i.id === 'park');
  assert.deepEqual([park.start, park.end], ['11:00', '12:00']);
  assert.deepEqual(store.trip.days.slice(1), before.days.slice(1));
  for (const id of ['flight', 'museum', 'stay1']) {
    assert.deepEqual(store.trip.days[0].items.find(i => i.id === id), before.days[0].items.find(i => i.id === id));
  }
});
check('a preview from an older revision (another tab saved first) is rejected without writing', () => {
  const trip = m.baseTrip();
  const p = m.previewEdit(trip, 'park', '10:30');
  const other = {trip: {...trip, revision: trip.revision + 1}, writes: 1};
  const r = m.saveEdit(other, p);
  assert.equal(r.result.code, 'STALE_REVISION');
  assert.equal(r.store.writes, 1);
});
check('no provider key, token or live URL appears in the prototype', () => {
  assert.doesNotMatch(html, /sk-[A-Za-z0-9]{8,}|Bearer |api\.openai\.com|maps\.googleapis/);
});
console.log(passed + '/12 checks passed');
