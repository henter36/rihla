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
  assert.match(fx.errorView(err(404)).text, /غير متاح على هذا الخادم بعد/);
  assert.match(fx.errorView(err(403, 'FIXTURE_OPERATION_BLOCKED')).text, /غير متاح على هذا الخادم بعد/);
  assert.match(fx.errorView(err(403, 'CONTEXT_NOT_AUTHORIZED')).text, /الموافقة/);
  assert.equal(fx.errorView(err(409, 'REQUEST_CONFLICT')).recoverable, true);
  assert.doesNotMatch(fx.errorView(err(400, 'INVALID_REQUEST')).text, /INVALID/);
});

test('saved plans: listed apart from dated trips and read back as the same plan', () => {
  assertSchema('UnifiedTripFixtureListProposed', T.list);
  assert.deepEqual(fx.savedList(T.list), [{id: T.list.trips[0].id, title: 'إسبانيا', text: 'خطة مرنة · التواريخ لم تُحدد بعد'}]);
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
  assert.match(screen, /const \[\{requestId,body\}\]=useState\(/);
});
