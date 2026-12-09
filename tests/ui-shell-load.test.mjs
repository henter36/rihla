import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const sl = require('../mobile/ui/shell-load.cjs');
const vm = require('../mobile/ui/view-models.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const fail = (status, code) => () => Promise.reject(Object.assign(new Error('x'), {status, code}));
const ok = value => () => Promise.resolve(value);

test('shell load: a failing section is reported, the others still load', async () => {
  const {values, unavailable} = await sl.loadOptional({
    actions: fail(500),
    now: ok({phase: 'before'}),
    preferences: ok({revision: 1}),
    inbox: ok({items: []}),
    requests: ok({items: []}),
  });
  assert.equal(values.actions, null);
  assert.deepEqual(values.now, {phase: 'before'});
  assert.deepEqual(values.preferences, {revision: 1});
  assert.deepEqual(unavailable, ['actions']);
});

test('shell load: absent routes and the device-test refusal read as null, not as a failure', async () => {
  const {values, unavailable} = await sl.loadOptional({
    preferences: fail(404),
    inbox: fail(405),
    requests: fail(403, 'FIXTURE_OPERATION_BLOCKED'),
    actions: null,
  });
  assert.deepEqual(values, {preferences: null, inbox: null, requests: null, actions: null});
  assert.deepEqual(unavailable, []);
});

test('shell load: a thrown fetcher is caught like a rejected one', async () => {
  const {unavailable} = await sl.loadOptional({now: () => { throw new Error('boom'); }});
  assert.deepEqual(unavailable, ['now']);
});

test('shell load: the note names only what failed on the tab in view', () => {
  assert.equal(sl.unavailableNote(['actions', 'now'], 'trips'), 'تعذر تحميل ما ينقص الرحلة. بقية التطبيق يعمل؛ أعد المحاولة.');
  assert.match(sl.unavailableNote(['actions', 'requests'], 'trips'), /ما ينقص الرحلة وطلبات الحجز/);
  assert.match(sl.unavailableNote(['now'], 'now'), /شاشة «الآن»/);
  assert.match(sl.unavailableNote(['preferences', 'inbox'], 'account'), /تفضيلات السفر والحجوزات الواردة/);
  assert.equal(sl.unavailableNote(['now'], 'trips'), null);
  assert.equal(sl.unavailableNote([], 'trips'), null);
  assert.equal(sl.unavailableNote(undefined, 'trips'), null);
});

test('shell load: «الآن» that failed says so instead of «لا رحلة قريبة»', () => {
  const trip = {id: 't1', destination: 'خيرونا', phase: 'before'};
  assert.equal(vm.nowView({now: null, trip, unavailable: true}).mode, 'unavailable');
  assert.equal(vm.nowView({now: null, trip}).mode, 'idle');
  assert.equal(vm.nowView({now: {phase: 'none'}, trip: null, unavailable: true}).mode, 'idle');
});

test('shell load: actions that failed do not raise the count-mismatch warning', () => {
  const trips = {trips: [{id: 't1', destination: 'خيرونا', phase: 'before', startDate: '2027-01-10', endDate: '2027-01-12', actionCount: 3}]};
  const base = {trips, actions: null, today: '2027-01-01'};
  assert.equal(vm.tripsView(base).warnings.length, 1);
  assert.equal(vm.tripsView({...base, actionsUnavailable: true}).warnings.length, 0);
});

test('shell load: the shell requires only the trip list; no section is awaited on its own', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.match(shell, /const trips=await source\.get\('\/me\/trips'\)/);
  assert.match(shell, /await sl\.loadOptional\(\{/);
  assert.doesNotMatch(shell, /focus\?source\.get\(`\/trips\/\$\{focus\.id\}\/actions`\)/);
  assert.match(shell, /sl\.unavailableNote\(data\.unavailable,dest\)/);
});
