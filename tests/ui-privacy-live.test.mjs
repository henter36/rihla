// End-to-end: the session fixture's real privacy endpoints (#130) through the UI's live
// source and the privacy screen model (#121).
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import api from '../mobile/ui/api-source.cjs';
import pv from '../mobile/ui/privacy-model.cjs';
import {assertSchema} from './contract-response-check.mjs';

test('live: privacy summary, request receipt and duplicate refusal render as the screen shows them', async t => {
  const fixture = createOwnedSessionFixture();
  fixture.server.listen(0, '127.0.0.1'); await once(fixture.server, 'listening');
  t.after(() => new Promise(r => fixture.server.close(r)));
  const base = `http://127.0.0.1:${fixture.server.address().port}`;
  const [a, b] = fixture.accounts;
  const src = api.createApiSource({base, token: a.token});

  const first = pv.privacyView(await src.get('/me/privacy'));
  assert.equal(first.available, true);
  assert.match(first.storage.location, /اختبار/);
  assert.equal(first.noIntegrations, 'لا تكاملات مفعّلة.', 'no revoke button, so the unimplemented revoke route is never called');
  assert.deepEqual([first.canExport, first.canDelete, first.requests.length], [true, true, 0]);

  // The screen always sends confirm:true (AppShell sendPrivacy).
  const after = pv.privacyView(await src.post('/me/privacy/requests', {kind: 'delete', confirm: true}));
  assert.deepEqual([after.canDelete, after.canExport], [false, true]);
  assert.deepEqual([after.requests[0].title, after.requests[0].status.label], ['حذف بياناتي', 'استُلم']);
  assert.match(pv.confirmation({kind: 'delete'}, after).body, /استلام الطلب لا يعني تنفيذ الحذف/);

  await assert.rejects(src.post('/me/privacy/requests', {kind: 'delete', confirm: true}), e => {
    assert.equal(e.status, 409);
    assert.match(pv.privacyError(e), /طلب مفتوح/);
    return true;
  });

  // #134/#148: the delete request is scheduled 7 days ahead and can be cancelled from the screen.
  const scheduled = after.requests.find(r => r.title === 'حذف بياناتي');
  assert.match(scheduled.schedule, /^يُنفذ تلقائيًا في .+، ويمكنك إلغاؤه قبل ذلك\.$/);
  assert.equal(scheduled.canCancel, true);
  const cancelled = pv.privacyView(await src.post(`/me/privacy/requests/${encodeURIComponent(scheduled.id)}/cancel`, {confirm: true}));
  const gone = cancelled.requests.find(r => r.id === scheduled.id);
  assert.deepEqual([gone.status.label, gone.canCancel, gone.schedule, cancelled.canDelete], ['أُلغي', false, null, true]);
  await assert.rejects(src.post(`/me/privacy/requests/${encodeURIComponent(scheduled.id)}/cancel`, {confirm: true}), e => e.status === 409);

  // #134/#153: an export completes, is downloadable for 7 days, matches PrivacyExport, owner only.
  const ex = pv.privacyView(await src.post('/me/privacy/requests', {kind: 'export', confirm: true}));
  const ready = ex.requests.find(r => r.title === 'نسخة من بياناتي');
  assert.equal(ready.canDownload, true);
  assert.match(ready.schedule, /^متاحة للتنزيل حتى /);
  assert.equal(ex.canExport, true, 'a completed export does not block a new one');
  assertSchema('PrivacyExport', await src.get(`/me/privacy/requests/${encodeURIComponent(ready.id)}/export`));
  await assert.rejects(api.createApiSource({base, token: b.token}).get(`/me/privacy/requests/${encodeURIComponent(ready.id)}/export`), e => e.status === 404);

  // Another account sees none of it.
  const other = pv.privacyView(await api.createApiSource({base, token: b.token}).get('/me/privacy'));
  assert.equal(other.requests.length, 0);
});
