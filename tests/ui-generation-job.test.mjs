import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import gj from '../mobile/ui/generation-job.cjs';
import {createJobPreview} from '../mobile/ui/preview-generation-job.cjs';
import api from '../mobile/ui/api-source.cjs';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {assertSchema} from './contract-response-check.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const id = '11111111-1111-4111-8111-111111111111';

test('each contract state has one meaning on screen; nothing asks to search again', () => {
  assert.deepEqual(gj.jobOutcome({requestId: id, status: 'queued'}), {kind: 'wait', stage: 'استلمنا طلبك', text: 'يمكنك إغلاق الشاشة؛ الطلب محفوظ ونكمله، وتجده في «رحلاتي».'});
  assert.equal(gj.jobOutcome({requestId: id, status: 'running', stage: 'verification'}).stage, 'نتحقق من المصادر');
  assert.equal(gj.jobOutcome({requestId: id, status: 'running'}).stage, 'نعمل على برنامجك');
  assert.deepEqual(gj.jobOutcome({requestId: id, status: 'draft_ready', draftTripId: id, draftRevision: 1, expiresAt: '2027-01-01T00:00:00Z'}), {kind: 'draft'});
  assert.deepEqual(gj.jobOutcome({requestId: id, status: 'saved', savedTripId: 'trip-1'}), {kind: 'saved', tripId: 'trip-1'});
  assert.match(gj.jobOutcome({requestId: id, status: 'unknown_outcome'}).text, /لن نعيد البحث تلقائيًا/);
  assert.match(gj.jobOutcome({requestId: id, status: 'blocked'}).text, /راجعها/);
  assert.match(gj.jobOutcome({requestId: id, status: 'unavailable'}).text, /انتهت مدتها أو حُذفت/);
  assert.equal(gj.jobOutcome({status: 'something-new'}).kind, 'stop');
  for (const [k, s] of Object.entries(gj.STAGE)) assert.ok(s, k);
});

test('polling: 5 s growing by half, never more than 30 s', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(gj.pollDelay), [5000, 7500, 11250, 16875, 25313, 30000, 30000]);
});

test('a missing route (development server) is told apart from an unknown request', async () => {
  assert.equal(gj.routeMissing({status: 404, code: 'NOT_FOUND'}), false);
  assert.equal(gj.routeMissing({status: 404, code: 'GENERATION_DRAFT_UNAVAILABLE'}), true);
  assert.equal(gj.routeMissing({status: 409}), false);
  const db = openStore(':memory:'), token = 'test-job-route-token-1', server = createServer({store: db, token, env: {}});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const source = api.createApiSource({base: `http://127.0.0.1:${server.address().port}`, token});
    const e = await source.post('/itineraries/jobs', {requestId: id}).then(() => null, x => x);
    assert.equal(gj.routeMissing(e), true, 'the development server has no jobs route: the screen keeps the single request');
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});

test('preview: accepted at once, then running, then draft_ready; same ID with other input is refused', () => {
  const made = [];
  const p = createJobPreview(body => made.push(body.requestId));
  const body = {requestId: id, consent: true, destination: 'باريس'};
  const first = p.accept(body);
  assertSchema('GenerationJobActive', first);
  assert.deepEqual(p.accept(body), first, 'same request: no second attempt');
  assert.throws(() => p.accept({...body, destination: 'روما'}), {status: 409, code: 'GENERATION_REQUEST_ID_REUSED'});
  const running = p.status(id);
  assertSchema('GenerationJobStatus', running);
  assert.equal(running.status, 'running');
  const ready = p.status(id);
  assertSchema('GenerationJobStatus', ready);
  assert.equal(ready.status, 'draft_ready');
  p.status(id);
  assert.deepEqual(made, [id], 'the draft is made once');
  assert.throws(() => p.status('22222222-2222-4222-8222-222222222222'), {status: 404, code: 'NOT_FOUND'});
});

test('screen: polls only while open, a failed read is read again, never re-sent; leaving keeps the request', () => {
  const flow = read('mobile/ui/screens/NewTripFlow.js'), shell = read('mobile/ui/AppShell.js');
  assert.match(flow, /useEffect\(\(\)=>\(\)=>\{alive\.current=false;clearTimeout\(timer\.current\)\},\[\]\);/);
  const poll = flow.slice(flow.indexOf('const poll='), flow.indexOf('// A server without the jobs route'));
  assert.match(poll, /api\.jobStatus\(id\)/);
  assert.doesNotMatch(poll, /acceptJob|api\.generate|requestId\(\)/);
  assert.match(flow, /if\(!gj\.routeMissing\(e\)\)throw e;\n {2}return api\.generate\(body\)/);
  assert.match(flow, /title="عد إلى رحلاتي" accessibilityHint="الطلب يكتمل دونك؛ تجده في «رحلاتي»"/);
  assert.match(shell, /acceptJob:body=>source\.post\('\/itineraries\/jobs',body\)/);
  assert.match(shell, /jobStatus:id=>source\.get\(`\/itineraries\/jobs\/\$\{enc\(id\)\}`\)/);
});
