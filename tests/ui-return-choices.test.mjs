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
  assert.match(screen, /const body=rp\.request\(model,next\);\n {2}if\(!force&&last\.current&&rp\.sameRequest\(body,last\.current\)&&state\.preview&&!state\.error\)return;/, 'the body itself, revision included, is compared');
  assert.match(screen, /api\.preview\(body\)/, 'what is compared is exactly what is sent');
  assert.match(screen, /\.then\(preview=>dispatch\(\{type:'done',seq:id,preview\}\)\)/);
  assert.match(screen, /\.finally\(\(\)=>\{if\(id===seq\.current\)setBusy\(false\)\}\)/);
  assert.match(screen, /can\.retry&&<Button variant="outline" title="حاول مرة أخرى" disabled=\{busy\} onPress=\{\(\)=>run\(choice,true\)\}/, 'the only forced repeat is the traveler\'s own retry');
  assert.ok(screen.includes('<PlacePick title="اختر مكان الانطلاق" locality={locality} search={api.search} busy={busy} onPick={placeId=>run(rp.originChoice(choice,placeId))}/>'));
  assert.ok(screen.includes('<PlacePick title="غيّر مكان الانطلاق" locality={locality} search={api.search} busy={busy} onPick={placeId=>run(rp.originChoice(choice,placeId))}/>'));
  assert.ok(screen.includes("can.groundDestination&&<PlacePick title={view?.ask==='destination'?'اختر وجهتك':'غيّر وجهتك'} locality={locality} search={api.search} busy={busy} onPick={placeId=>run(rp.groundDestination(choice,placeId))}/>"));
  assert.match(screen, /can\.toGround&&<Button variant="quiet" title="لا رحلة طيران: أعود إلى مدينتي"/);
  assert.match(screen, /can\.typeFlight&&<Button variant="quiet" title="عندي رحلة طيران: أدخل موعدها"/);
  assert.match(screen, /const can=rp\.controls\(\{choice,preview,review,code,typing\}\);/);
  assert.match(screen, /onSubmit=\{manualDeparture=>run\(rp\.flightChoice\(choice,manualDeparture\)\)\}/);
  assert.match(screen, /can\.modes&&<ModePick options=\{rp\.modeOptions\(choice,preview\)\}/);
  assert.match(screen, /stale&&<Txt style=\{s\.caption\}>تقدير سابق؛ نعيد الحساب الآن\.<\/Txt>/);
  assert.match(read('mobile/ui/AppShell.js'), /<ReturnPlanFlow model=\{program\.model\} dayId=\{sheet\.dayId\} locality=\{program\.title\}/);
});

test('default ground: an estimate from the empty first request with no flight offers a typed flight and other places', () => {
  const preview = {status: 'ready_estimate', flight: null};
  const can = rp.controls({choice: {}, preview});
  assert.deepEqual(can, {modes: true, retry: false, changeOrigin: true, groundDestination: true, toGround: false, typeFlight: true},
    'no error is needed first: the flight, the start and the destination can all be changed from the estimate');
  assert.equal(rp.controls({choice: {}, preview, typing: true}).typeFlight, false, 'not offered while the form is open');
  const withFlight = rp.controls({choice: {}, preview: {status: 'ready_estimate', flight: {departureLocal: 'x'}}});
  assert.deepEqual([withFlight.typeFlight, withFlight.groundDestination, withFlight.changeOrigin], [false, false, true]);
  valid(rp.flightChoice({}, typed));
  valid(rp.groundDestination({}, 'synthetic-city'));
  valid(rp.originChoice({}, 'synthetic-start'));
});

test('a schedule conflict is recoverable: modes, start, and a ground/flight switch — the booking is untouched', () => {
  const flight = {status: 'schedule_conflict', flight: {departureLocal: 'x'}, conflicts: [{}]};
  const onFlight = rp.controls({choice: {bookingItemId: 'b1', segmentId: 's1', mode: 'car'}, preview: flight});
  assert.deepEqual([onFlight.modes, onFlight.changeOrigin, onFlight.toGround, onFlight.typeFlight, onFlight.retry], [true, true, true, false, false]);
  const faster = rp.modeChoice({bookingItemId: 'b1', segmentId: 's1', mode: 'car'}, 'taxi');
  assert.deepEqual(faster, {bookingItemId: 'b1', segmentId: 's1', mode: 'taxi'}, 'only the mode changes; the ticket reference is kept as is');
  valid(faster);
  const asGround = rp.groundChoice({bookingItemId: 'b1', segmentId: 's1', mode: 'taxi'});
  assert.equal(asGround.returnKind, 'ground');
  assert.equal('bookingItemId' in asGround, false, 'a ground preview reads no ticket and changes no booking');
  valid(asGround);
  const onGround = rp.controls({choice: asGround, preview: {status: 'schedule_conflict', flight: null, conflicts: [{}]}});
  assert.deepEqual([onGround.modes, onGround.toGround, onGround.typeFlight, onGround.groundDestination], [true, false, true, true]);
  const screen = read('mobile/ui/screens/ReturnPlanFlow.js');
  assert.doesNotMatch(screen, /view\?\.state==='ready_estimate'\|\|view\?\.state==='route_unavailable'/, 'modes are not limited to an estimate or no route any more');
});

test('a changed program revision drops the old estimate and asks again; older replies stay ignored', () => {
  assert.notEqual(JSON.stringify(rp.request({revision: 4}, {mode: 'taxi'})), JSON.stringify(rp.request({revision: 5}, {mode: 'taxi'})),
    'the same choice on a new revision is a different request');
  assert.equal(rp.sameRequest(rp.request({revision: 4}, {mode: 'taxi'}), rp.request({revision: 5}, {mode: 'taxi'})), false);
  let st = {seq: 0, preview: null, stale: false, error: ''};
  st = rp.previewState(st, {type: 'start', seq: 1});
  st = rp.previewState(st, {type: 'done', seq: 1, preview: {status: 'ready_estimate', leaveAt: 'OLD'}});
  st = rp.previewState(st, {type: 'start', seq: 2, drop: true});
  assert.deepEqual([st.preview, st.stale], [null, false], 'an estimate of the older program is not shown, not even as stale');
  st = rp.previewState(st, {type: 'done', seq: 1, preview: {leaveAt: 'LATE-OLD'}});
  assert.equal(st.preview, null, 'a reply for the older revision is ignored');
  st = rp.previewState(st, {type: 'done', seq: 2, preview: {leaveAt: 'NEW'}});
  assert.equal(st.preview.leaveAt, 'NEW');
  const screen = read('mobile/ui/screens/ReturnPlanFlow.js');
  assert.match(screen, /again\.current=\(\)=>run\(choice,true,true\);/);
  assert.match(screen, /useEffect\(\(\)=>\{\n {2}if\(revision\.current!==model\.revision\)\{revision\.current=model\.revision;again\.current\(\)\}\n \},\[model\.revision\]\);/);
  assert.match(screen, /dispatch\(\{type:'start',seq:id,drop\}\)/);
});
