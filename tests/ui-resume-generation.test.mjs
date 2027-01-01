import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import nt from '../mobile/ui/new-trip-model.cjs';
import api from '../mobile/ui/api-source.cjs';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const id = '11111111-1111-4111-8111-111111111111', now = Date.parse('2027-01-01T10:00:00Z');

test('only the request ID and the typed destination are kept, for at most an hour', () => {
  const r = nt.pendingRecord(id, '  إسطنبول  ', now);
  assert.deepEqual(Object.keys(r).sort((a, b) => a.localeCompare(b)), ['destination', 'requestId', 'savedAt', 'v']);
  assert.equal(r.destination, 'إسطنبول');
  assert.equal(nt.pendingRecord(id, 'x'.repeat(200), now).destination.length, 80);
  const text = JSON.stringify(r);
  assert.deepEqual(nt.readPending(text, now + 59 * 60000), r);
  assert.equal(nt.readPending(text, now + nt.PENDING_TTL_MS + 1), null, 'older than an hour');
  assert.equal(nt.readPending(text, now - 1), null, 'saved in the future');
  for (const bad of [null, '', '{', '[]', JSON.stringify({...r, v: 2}), JSON.stringify({...r, requestId: 'not-a-uuid'}), JSON.stringify({...r, destination: 3})]) {
    assert.equal(nt.readPending(bad, now), null, String(bad));
  }
  assert.throws(() => nt.pendingRecord('nope', 'x', now), /غير صالح/);
});

test('the reminder names the destination; a miss is explained and never retried', () => {
  assert.equal(nt.pendingView({destination: 'إسطنبول'}).title, 'برنامج «إسطنبول» كان قيد الإعداد');
  assert.equal(nt.pendingView({destination: ''}).title, 'برنامج رحلتك كان قيد الإعداد');
  assert.match(nt.resumeError({status: 404, code: 'GENERATION_DRAFT_UNAVAILABLE'}), /ما زال البحث جاريًا أو انتهت مدتها \(30 دقيقة\)/);
  assert.equal(nt.resumeError({offline: true}), 'لا اتصال؛ لم يُرسل الطلب.');
});

test('real server: an unknown or ended draft answers 404 GENERATION_DRAFT_UNAVAILABLE, mapped to the explanation', async () => {
  const db = openStore(':memory:'), token = 'test-resume-token-1234', server = createServer({store: db, token, env: {}});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const source = api.createApiSource({base: `http://127.0.0.1:${server.address().port}`, token});
    const e = await source.get(`/itineraries/${id}`).then(() => null, x => x);
    assert.equal(e.status, 404);
    assert.equal(e.code, 'GENERATION_DRAFT_UNAVAILABLE');
    assert.match(nt.resumeError(e), /لم نجد المسودة/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});

test('screens: kept on generate, cleared on save or dismiss and on sign-out; resume reads once, never generates', () => {
  const flow = read('mobile/ui/screens/NewTripFlow.js'), shell = read('mobile/ui/AppShell.js'), store = read('mobile/ui/offline-store.js'), trips = read('mobile/ui/screens/TripsScreen.js');
  // Kept (and, on the synthetic web host, written to the tab) before the request is sent (#607).
  const start = flow.slice(flow.indexOf(' const start=async({requestId})'),flow.indexOf('  call(api.requestId().then(start)'));
  assert.match(start, /const body=nt\.buildRequest\(form,requestId\);/);
  assert.match(start, /const record=nt\.pendingRecord\(requestId,form\.destination\);/);
  assert.match(start, /await remember\(record,key\);\s*submitted=true;\s*return submit\(body\);/);
  assert.match(flow, /setAttempt\(record\?\.requestId\?\?null\);setAttemptKey\(key\);\s*return onAttempt\?\.\(record\?\.requestId\?\?null,record\?\.destination,null,record\);/);
  assert.match(flow, /onAttempt\?\.\(null\);onSaved\(/);
  const resume = flow.slice(flow.indexOf('begin.current=()=>{'), flow.indexOf('useEffect(()=>begin.current(),[]);'));
  assert.match(resume, /api\.jobStatus\(id\)/);
  assert.match(resume, /return legacyResume\(id\)/);
  assert.doesNotMatch(resume, /api\.generate|api\.requestId/);
  assert.match(store, /clear\(\) \{\n {6}remove\(key, 'snapshot'\);\n {6}remove\(key, 'optin'\);\n {6}remove\(key, 'pending'\);/);
  assert.match(shell, /onDismiss:source\.operatorPilot\?null:\(\)=>pending\.remember\(null\)/);
  assert.match(shell, /pending\.record&&!offline/);
  assert.match(trips, /accessibilityHint="يزيل التذكير من هذا الجهاز؛ لا يحذف شيئًا من الخادم"/);
});
