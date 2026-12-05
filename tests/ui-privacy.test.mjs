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
  const [mail, cal] = v.integrations;
  assert.equal(mail.access, 'الصلاحية: قراءة');
  assert.deepEqual([mail.status.label, mail.canRevoke], ['مفعّل', true]);
  assert.match(mail.since, /^منذ 20 نوفمبر$/);
  assert.deepEqual([cal.status.label, cal.canRevoke, cal.since], ['مسحوب', false, null]);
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
  assert.ok(shell.includes('source.post(path,{...body,confirm:true})'));
  assert.ok(shell.includes("source.get('/me/privacy').then"));
  const screen = read('mobile/ui/screens/PrivacyScreen.js');
  assert.match(screen, /aria-level=\{1\}>بياناتي والخصوصية/);
  assert.match(screen, /تبقى بقية رِحلة تعمل/);
});
