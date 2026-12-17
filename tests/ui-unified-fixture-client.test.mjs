// The flexible plan's test transport on the app side (#615): bodies against the proposed schemas,
// envelopes from the contract's own examples, and no new search when a result is unknown.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const tr = require('../mobile/ui/trip-request-model.cjs');
const fx = require('../mobile/ui/unified-fixture-client.cjs');
const T = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-fixture-transport.json', import.meta.url), 'utf8'));
const RID = T.request.requestId;
const NOW = Date.parse('2026-12-14T08:00:00Z');
const spain = () => tr.setField(tr.newRequest({id: 'trip-1', now: NOW}), 'destination', 'إسبانيا');

test('a request id is a v4 UUID and differs per request', () => {
  const a = fx.newRequestId(), b = fx.newRequestId();
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(a, b);
});

test('no body without consent; with consent a valid request that names it', () => {
  assert.equal(fx.requestBody(spain(), null, RID).ok, false);
  const req = tr.grantConsent(spain(), null, NOW), out = fx.requestBody(req, null, RID);
  assert.equal(out.ok, true);
  assertSchema('UnifiedTripRequestProposed', out.body);
  assert.equal(out.body.authorizationRef, `consent:${req.consent.digest}`);
  assert.deepEqual(out.body.context.destination, T.request.context.destination);
  assert.deepEqual(out.body.timing, T.request.timing);
});

test('every envelope in the contract example: plan with its save body, questions, saved, unknown, unavailable', () => {
  for (const k of ['draftReady', 'clarification', 'alreadySaved', 'unknown', 'unavailable']) assertSchema('UnifiedTripFixtureAttemptProposed', T[k]);
  const plan = fx.attemptView(T.draftReady, RID);
  assert.equal(plan.kind, 'plan');
  assert.deepEqual(plan.save, T.save);
  assertSchema('UnifiedTripSaveProposed', plan.save);
  assert.equal(plan.view.route.join(' ← '), 'مدريد · 3 ليالٍ ← غرناطة · ليلتان');
  assert.equal(fx.attemptView(T.clarification, RID).kind, 'clarification');
  assert.deepEqual(fx.attemptView(T.alreadySaved, RID), {kind: 'saved', tripId: T.alreadySaved.tripId});
  assert.equal(fx.attemptView(T.unknown, RID).kind, 'unknown');
  assert.equal(fx.attemptView(T.unavailable, RID).kind, 'unavailable');
});

test('a reply for another request is not shown', () => {
  assert.equal(fx.attemptView(T.draftReady, '00000000-0000-4000-8000-0000000000ff').kind, 'invalid');
});

test('errors: fixed Arabic text; 503 and a lost connection are read back, not searched again', () => {
  const err = (status, error) => Object.assign(new Error('x'), {status, code: error, body: {error}});
  assert.deepEqual(fx.errorView(err(503, 'FIXTURE_UNAVAILABLE')).recoverable, true);
  assert.equal(fx.errorView({status: 0, offline: true}).kind, 'unknown');
  const lostSave = fx.errorView({status: 0, offline: true}, 'save');
  assert.match(lostSave.text, /احفظها مرة أخرى؛ لن تتكرر/);
  assert.equal(lostSave.recoverable, undefined, 'a lost save is saved again, not recovered as a new plan');
  assert.match(fx.errorView(err(404)).text, /غير متاح على هذا الخادم بعد/);
  assert.match(fx.errorView(err(403, 'FIXTURE_OPERATION_BLOCKED')).text, /غير متاح على هذا الخادم بعد/);
  assert.match(fx.errorView(err(403, 'CONTEXT_NOT_AUTHORIZED')).text, /الموافقة/);
  assert.equal(fx.errorView(err(409, 'REQUEST_CONFLICT')).recoverable, true);
  assert.doesNotMatch(fx.errorView(err(400, 'INVALID_REQUEST')).text, /INVALID/);
});

test('saved plans: listed apart from dated trips and read back as the same plan', () => {
  assertSchema('UnifiedTripFixtureListProposed', T.list);
  assert.deepEqual(fx.savedList(T.list), [{id: T.list.trips[0].id, title: 'إسبانيا', text: 'خطة مرنة · التواريخ لم تُحدد بعد', suggested: null}]);
  assert.deepEqual(fx.savedList(null), []);
  const v = fx.savedView({kind: 'flexible', ...T.saved});
  assert.equal(v.title, 'إسبانيا');
  assert.equal(v.plan.kind, 'flexible');
});

test('the transport paths are the proposed ones, and the shell keeps one transport object', () => {
  const seen = [], src = {post: (p, b) => seen.push(['POST', p]), get: p => seen.push(['GET', p])};
  const api = fx.fixtureApi(src);
  api.start({}); api.recover({}); api.save({}); api.list(); api.read('a b');
  assert.deepEqual(seen.map(x => x.join(' ')), ['POST /unified-trip-fixture/requests', 'POST /unified-trip-fixture/recover', 'POST /unified-trip-fixture/save', 'GET /unified-trip-fixture/trips', 'GET /unified-trip-fixture/trips/a%20b']);
  const shell = readFileSync(new URL('../mobile/ui/AppShell.js', import.meta.url), 'utf8');
  assert.match(shell, /const fixture=useMemo\(\(\)=>fx\.fixtureApi\(source\),\[source\]\)/);
  const screen = readFileSync(new URL('../mobile/ui/screens/TripStart.js', import.meta.url), 'utf8');
  assert.match(screen, /const \[\{requestId,body,resumed\}\]=useState\(/);
});

// v28 (owner, 14 Dec; contract #618): dates the model suggests, its program on them, a cost for the group.
const V = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-v28-suggested-trip.json', import.meta.url), 'utf8'));
test('v28: suggested dates with their reason, the program on them and the group cost; the trip keeps no dates', () => {
  const RV = V.request.requestId;
  assertSchema('UnifiedTripFixtureAttemptProposed', V.draftReady);
  const a = fx.attemptView(V.draftReady, RV);
  assert.equal(a.kind, 'plan');
  assert.deepEqual(a.save, V.save);
  assert.deepEqual(a.view.suggested, {label: 'تواريخ مقترحة', range: '22 – 25 ديسمبر', reason: V.draftReady.outcome.plan.suggestedDates.reason, startDate: '2026-12-22', endDate: '2026-12-25'});
  assert.equal(a.view.program.days.length, V.draftReady.outcome.plan.suggestedProgram.referencePlan.days.length);
  assert.equal(a.view.program.days[0].label, 'الثلاثاء 22 ديسمبر');
  assert.match(a.view.cost.text, /للمجموعة/);
  assert.match(a.view.note, /مقترحة وتقديرية/);
  assert.deepEqual(V.request.timing, {startDate: null, endDate: null, window: null, durationDays: null, season: null}, 'the request carries no dates');
});
test('v28: a saved plan is listed with its suggested dates, labelled as suggested', () => {
  assertSchema('UnifiedTripFixtureListProposed', V.list);
  assert.deepEqual(fx.savedList(V.list), [{id: V.list.trips[0].id, title: 'مدريد وإشبيلية', text: 'تواريخ مقترحة · 22 – 25 ديسمبر', suggested: '22 – 25 ديسمبر'}]);
  const v = fx.savedView(V.saved);
  assert.equal(v.plan.suggested.range, '22 – 25 ديسمبر');
  assert.ok(v.plan.program.days.length > 0);
});
test('v28: anything but a model suggestion is not shown as suggested dates', () => {
  const uc = require('../mobile/ui/unified-trip-client.cjs');
  assert.equal(uc.suggestedView({startDate: '2026-12-22', endDate: '2026-12-25', source: 'typed', reason: 'x'}), null);
  assert.equal(uc.suggestedView(null), null);
});

test('#320: a flexible request in flight is resumed only with its own id and exact body', () => {
  const body = {...T.request};
  const record = {v: 1, requestId: body.requestId, destination: 'إسبانيا', savedAt: 1, flexible: {body}};
  assert.deepEqual(fx.flexibleResume(record), {requestId: body.requestId, body, destination: 'إسبانيا'});
  assert.equal(fx.flexibleResume({...record, requestId: '00000000-0000-4000-8000-0000000000ff'}), null, 'another request id');
  assert.equal(fx.flexibleResume({v: 1, requestId: body.requestId, destination: 'x', savedAt: 1}), null, 'a dated attempt is not flexible');
  assert.equal(fx.flexibleResume(null), null);
});

test('#320: the screen keeps the request before sending, reads a resumed one back, and never resends on re-render', () => {
  const screen = readFileSync(new URL('../mobile/ui/screens/TripStart.js', import.meta.url), 'utf8');
  const before = screen.indexOf("const writing=step==='start'&&attempt.current(requestId,");
  const send = screen.indexOf("Promise.resolve(writing).then(ok=>ok===false?null:fixture.start(body.body))");
  assert.ok(before >= 0 && send > before, 'the initial request waits for the pending record');
  assert.match(screen, /const first=resumed\?'recover':'start';/);
  assert.match(screen, /\},\[fixture,body,requestId\]\);/, 'the handler is not a dependency of sending');
  const shell = readFileSync(new URL('../mobile/ui/AppShell.js', import.meta.url), 'utf8');
  assert.match(shell, /flexible\?\{flexible:\{body:flexible\}\}:\{\}/);
  assert.match(shell, /const flexibleSaved=\(\)=>\{pending\.remember\(null\);/);
});

test('#633: the label beside a result says what produced it; never «verified»', () => {
  assert.match(fx.sourceNote('live_public_pilot').text, /نموذج حي.*لم يتحقق منها أحد بعد/);
  assert.match(fx.sourceNote('injected_test').text, /اصطناعية، وليست بحثًا حقيقيًا/);
  assert.equal(fx.sourceNote('synthetic').text, fx.sourceNote('injected_test').text);
  assert.equal(fx.sourceNote(undefined), null);
  for (const k of ['live_public_pilot', 'injected_test', 'synthetic', 'saved_public_report']) assert.doesNotMatch(fx.sourceNote(k).text, /مؤكد|موثوق|متحقق/);
});
