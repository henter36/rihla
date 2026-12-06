import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import pm from '../mobile/ui/privacy-model.cjs';
import {assertSchema} from './contract-response-check.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const summary = JSON.parse(read('contracts/examples/proposed/privacy.json'));
const clone = x => JSON.parse(JSON.stringify(x));

test('the preview example matches the contract', () => {
  assertSchema('PrivacySummary', summary);
  assertSchema('PrivacyRequestCreate', {kind: 'delete', confirm: true});
  assert.throws(() => assertSchema('PrivacyRequestCreate', {kind: 'delete', confirm: false}));
  assert.throws(() => assertSchema('PrivacyConfirm', {}));
});

test('storage, retention and integrations are shown as the server reports them', () => {
  const v = pm.privacyView(summary);
  assert.equal(v.available, true);
  assert.equal(v.storage.location, summary.storage.location);
  assert.match(v.categories[2].detail, /يُحتفظ بها: تفاصيل الحجز الدنيا فقط/);
  const [mail, send, cal] = v.integrations;
  assert.equal(mail.access, 'الصلاحية: قراءة');
  assert.deepEqual([mail.status.label, mail.canRevoke], ['مفعّل', true]);
  assert.match(mail.since, /^منذ 20 نوفمبر$/);
  assert.deepEqual([cal.status.label, cal.canRevoke, cal.since], ['مسحوب', false, null]);
  // Owner decisions #196: sending on the traveler's behalf is a revocable permission; the kept
  // correspondence is a disclosed category with its own retention.
  assert.deepEqual([send.label, send.access, send.canRevoke], ['الحجز عنك بالبريد', 'الصلاحية: إرسال نيابةً عنك', true]);
  assert.match(send.onRevoke, /لا تُلغى تلقائيًا/);
  const kept = v.categories.find(c => c.id === 'booking-requests');
  assert.match(kept.detail, /مشفّرة\) · يُحتفظ بها: حتى 90 يومًا بعد انتهاء الرحلة/);
  assert.equal(pm.privacyView({...summary, integrations: []}).noIntegrations, 'لا تكاملات مفعّلة.');
  assert.equal(pm.privacyView({...summary, integrations: [{...summary.integrations[0], access: ['read', 'send']}]}).integrations[0].access, 'الصلاحية: قراءة وإرسال نيابةً عنك');
});

test('one open request per kind; newest first', () => {
  const s = clone(summary);
  s.requests.push({id: 'pr-2', kind: 'delete', status: 'in_progress', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', note: null});
  const v = pm.privacyView(s);
  assert.deepEqual([v.canExport, v.canDelete], [true, false]);
  assert.deepEqual(v.requests.map(r => [r.title, r.status.label]), [['حذف بياناتي', 'قيد المعالجة'], ['نسخة من بياناتي', 'اكتمل']]);
});

test('every change is confirmed with its exact effect first', () => {
  const v = pm.privacyView(summary);
  const revoke = pm.confirmation({kind: 'revoke', id: 'booking-mail'}, v);
  assert.equal(revoke.title, 'سحب إذن «بريد الحجوزات»؟');
  assert.match(revoke.body, /البرنامج والتقويم يعملان/);
  const del = pm.confirmation({kind: 'delete'}, v);
  assert.equal(del.danger, true);
  assert.match(del.body, /لا يمكن التراجع/);
  assert.ok(del.body.includes(summary.storage.backups), 'deletion states the backup effect');
  assert.match(pm.confirmation({kind: 'export'}, v).body, /لا تتضمن بيانات المسافرين الآخرين/);
  assert.equal(pm.confirmation({kind: 'revoke', id: 'missing'}, v), undefined);
});

test('missing endpoint degrades to the support path; errors are Arabic', () => {
  assert.match(pm.privacyView(null).message, /تواصل مع الدعم/);
  assert.match(pm.privacyError({status: 409}), /حدّثناها/);
  assert.match(pm.privacyError({status: 404}), /غير متاحة/);
  assert.match(pm.privacyError({offline: true}), /لا اتصال/);
});

test('UI wiring: account row opens the screen; requests always send confirm:true', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.ok(shell.includes("if(id==='data'){openPrivacy();return}"));
  const hook = read('mobile/ui/use-privacy.js');
  assert.ok(hook.includes('source.post(path,{...body,confirm:true})'));
  assert.ok(hook.includes("source.get('/me/privacy').then"));
  const screen = read('mobile/ui/screens/PrivacyScreen.js');
  assert.match(screen, /aria-level=\{1\}>بياناتي والخصوصية/);
  assert.match(screen, /تبقى بقية رِحلة تعمل/);
  assert.ok(hook.includes('/me/privacy/requests/${enc(id)}/cancel'));
  assert.ok(hook.includes('/me/privacy/requests/${encodeURIComponent(id)}/export'));
  assert.ok(hook.includes('.then(saveExport)'));
  assert.match(read('mobile/ui/export-file.js'), /Sharing\.shareAsync/);
});

test('owner decisions: delete runs after 7 days and can be cancelled; export downloads in-app for 7 days', () => {
  const now = Date.parse('2026-12-05T12:00:00Z');
  const s = clone(summary);
  s.requests = [
    {id: 'd1', kind: 'delete', status: 'received', createdAt: '2026-12-05T11:00:00Z', updatedAt: '2026-12-05T11:00:00Z', note: null, executeAfter: '2026-12-12T11:00:00Z', downloadUntil: null, canCancel: true},
    {id: 'e1', kind: 'export', status: 'completed', createdAt: '2026-12-04T10:00:00Z', updatedAt: '2026-12-04T10:05:00Z', note: null, executeAfter: null, downloadUntil: '2026-12-11T10:05:00Z', canCancel: false},
    {id: 'e0', kind: 'export', status: 'completed', createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-20T10:05:00Z', note: null, executeAfter: null, downloadUntil: '2026-11-27T10:05:00Z', canCancel: false},
  ];
  assertSchema('PrivacySummary', s);
  const v = pm.privacyView(s, now);
  const [del, fresh, old] = v.requests;
  assert.equal(del.schedule, 'يُنفذ تلقائيًا في 12 ديسمبر، ويمكنك إلغاؤه قبل ذلك.');
  assert.deepEqual([del.canCancel, del.canDownload], [true, false]);
  assert.deepEqual([fresh.canDownload, fresh.schedule], [true, 'متاحة للتنزيل حتى 11 ديسمبر.']);
  assert.deepEqual([old.canDownload, old.schedule], [false, 'انتهت مدة التنزيل؛ اطلب نسخة جديدة.']);
  assert.equal(pm.privacyView({...s, requests: [{...s.requests[2], note: 'نسختك جاهزة'}]}, now).requests[0].note, null, 'stale ready-note hidden after expiry');
  assert.deepEqual([v.canDelete, v.canExport], [false, true], 'a completed export does not block a new one');
  assert.match(pm.confirmation({kind: 'delete'}, v).body, /تلقائيًا بعد 7 أيام، ويمكنك إلغاء الطلب/);
  assert.match(pm.confirmation({kind: 'delete'}, v).body, /سجل مختصر للطلب/);
  assert.equal(pm.confirmation({kind: 'cancel', id: 'd1'}, v).cta, 'ألغِ الطلب');
  assert.match(pm.privacyError({status: 410}), /انتهت مدة تنزيل/);
  const cancelled = pm.privacyView({...s, requests: [{...s.requests[0], status: 'cancelled', canCancel: false, executeAfter: null}]}, now).requests[0];
  assert.deepEqual([cancelled.status.label, cancelled.canCancel, cancelled.schedule], ['أُلغي', false, null]);
  assertSchema('PrivacyExport', JSON.parse(read('contracts/examples/proposed/privacy-export.json')));
});
