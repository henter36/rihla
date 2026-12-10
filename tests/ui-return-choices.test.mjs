// #481: the return plan lets the traveler name the start or the ground destination, type a flight
// after a ground preview, choose among the engine's modes, and never shows a stale estimate as
// current. Every request is checked against the approved contract; synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const rp = require('../mobile/ui/return-plan-model.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const model = {revision: 4};
const valid = choice => assertSchema('ReturnPlanPreviewRequest', JSON.parse(JSON.stringify(rp.request(model, choice))));
const typed = rp.manualDeparture({airport: 'ist', date: '2027-01-05', time: '02:00'}, 'Europe/Istanbul').value;

test('the start can be a place the traveler names; the destination of a ground return too', () => {
  const start = rp.originChoice({mode: 'taxi'}, 'synthetic-start');
  assert.deepEqual(start, {mode: 'taxi', origin: {kind: 'selected_place', placeId: 'synthetic-start'}});
  valid(start);
  const home = rp.groundDestination({bookingItemId: 'b1', segmentId: 's1', manualDeparture: typed, origin: {kind: 'last_lodging'}}, 'synthetic-city');
  assert.deepEqual(home, {origin: {kind: 'last_lodging'}, returnKind: 'ground', destination: {kind: 'selected_place', placeId: 'synthetic-city'}}, 'no flight field survives');
  valid(home);
  assert.equal(rp.originChoice({}, ''), null);
  assert.equal(rp.groundDestination({}, null), null);
});

test('a typed flight after a ground preview drops the ground kind and the ground destination', () => {
  const ground = rp.groundDestination({origin: {kind: 'last_lodging'}, routeBufferMinutes: 30}, 'synthetic-city');
  const flight = rp.flightChoice(ground, typed);
  assert.deepEqual(flight, {origin: {kind: 'last_lodging'}, routeBufferMinutes: 30, manualDeparture: typed});
  valid(flight);
  const airport = {kind: 'selected_airport', placeId: 'p', airport: 'IST', terminal: null, confirm: true};
  assert.deepEqual(rp.flightChoice({destination: airport}, typed).destination, airport, 'a confirmed airport is not thrown away');
});

test('modes: the engine\'s four, none assumed, a failed one marked', () => {
  assert.deepEqual(rp.MODES, ['transit', 'taxi', 'car', 'walk']);
  const none = rp.modeOptions({}, {status: 'ready_estimate'});
  assert.equal(none.filter(o => o.current).length, 0, 'no mode is preselected — not even a car');
  const failed = rp.modeOptions({mode: 'transit'}, {status: 'route_unavailable'});
  assert.deepEqual(failed.map(o => [o.value, o.current, o.failed]), [['transit', true, true], ['taxi', false, false], ['car', false, false], ['walk', false, false]]);
  for (const m of rp.MODES) valid(rp.modeChoice({origin: {kind: 'last_lodging'}}, m));
  assert.equal(rp.modeChoice({}, 'plane'), null);
});

test('one estimate at a time: a late reply is ignored, a failure hides the old estimate', () => {
  let st = {seq: 0, preview: null, stale: false, error: ''};
  st = rp.previewState(st, {type: 'start', seq: 1});
  st = rp.previewState(st, {type: 'done', seq: 1, preview: {status: 'ready_estimate', leaveAt: 'A'}});
  assert.deepEqual([st.preview.leaveAt, st.stale], ['A', false]);
  st = rp.previewState(st, {type: 'start', seq: 2});
  assert.equal(st.stale, true, 'the shown estimate is marked while a new one is computed');
  st = rp.previewState(st, {type: 'start', seq: 3});
  st = rp.previewState(st, {type: 'done', seq: 2, preview: {leaveAt: 'LATE'}});
  assert.equal(st.preview.leaveAt, 'A', 'the reply to an older request is ignored');
  st = rp.previewState(st, {type: 'fail', seq: 3, error: 'تغيّرت الرحلة'});
  assert.deepEqual([st.preview, st.error, st.stale], [null, 'تغيّرت الرحلة', false], 'a failure (e.g. 409) never leaves the old estimate shown as current');
  st = rp.previewState(st, {type: 'fail', seq: 2, error: 'old'});
  assert.equal(st.error, 'تغيّرت الرحلة');
  assert.equal(rp.sameRequest({a: 1, b: {c: 2}}, {a: 1, b: {c: 2}}), true);
  assert.equal(rp.sameRequest({mode: 'taxi'}, {mode: 'car'}), false);
});

test('wiring: no repeated request without a change, explicit retry, search for start and destination, mode choice', () => {
  const screen = read('mobile/ui/screens/ReturnPlanFlow.js');
  assert.match(screen, /if\(!force&&last\.current&&rp\.sameRequest\(next,last\.current\)&&state\.preview&&!state\.error\)return;/);
  assert.match(screen, /\.then\(preview=>dispatch\(\{type:'done',seq:id,preview\}\)\)/);
  assert.match(screen, /\.finally\(\(\)=>\{if\(id===seq\.current\)setBusy\(false\)\}\)/);
  assert.match(screen, /title="حاول مرة أخرى" disabled=\{busy\} onPress=\{\(\)=>run\(choice,true\)\}/, 'the only forced repeat is the traveler\'s own retry');
  assert.ok(screen.includes('<PlacePick title="اختر مكان الانطلاق" locality={locality} search={api.search} busy={busy} onPick={placeId=>run(rp.originChoice(choice,placeId))}/>'));
  assert.ok(screen.includes("choice.returnKind==='ground'&&<PlacePick title=\"اختر وجهتك\" locality={locality} search={api.search} busy={busy} onPick={placeId=>run(rp.groundDestination(choice,placeId))}/>"));
  assert.match(screen, /choice\.returnKind!=='ground'&&<Button variant="quiet" title="لا رحلة طيران: أعود إلى مدينتي"/, 'the ground button is not offered again for the same request');
  assert.match(screen, /title="عندي رحلة طيران: أدخل موعدها"/);
  assert.match(screen, /onSubmit=\{manualDeparture=>run\(rp\.flightChoice\(choice,manualDeparture\)\)\}/);
  assert.match(screen, /<ModePick options=\{rp\.modeOptions\(choice,preview\)\}/);
  assert.match(screen, /stale&&<Txt style=\{s\.caption\}>تقدير سابق؛ نعيد الحساب الآن\.<\/Txt>/);
  assert.match(read('mobile/ui/AppShell.js'), /<ReturnPlanFlow model=\{program\.model\} dayId=\{sheet\.dayId\} locality=\{program\.title\}/);
});
