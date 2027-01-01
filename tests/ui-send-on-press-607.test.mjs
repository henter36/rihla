// #607 (owner, 17 Dec): no consent tick in ordinary trip setup («البداية» and «رحلة جديدة»).
// A note under the button says the press sends the current inputs; opening the page or editing
// sends nothing. Each attempt keeps one id: a second press or a reload reads it back, and an
// unverifiable attempt is said plainly instead of being sent again. Saving, booking and payment
// keep their own acknowledgements, and account or mail permissions are untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const nt = require('../mobile/ui/new-trip-model.cjs');
const tr = require('../mobile/ui/trip-request-model.cjs');
const fx = require('../mobile/ui/unified-fixture-client.cjs');
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const flow = read('mobile/ui/screens/NewTripFlow.js');
const start = read('mobile/ui/screens/TripStart.js');
const NOW = Date.parse('2026-12-17T08:00:00Z');

test('no consent tick on either screen; the note sits under the button that sends', () => {
  assert.doesNotMatch(flow, /أوافق على إرسال الوجهة/);
  assert.doesNotMatch(start, /أوافق على إرسال/);
  assert.doesNotMatch(start, /consentView/);
  assert.match(flow, /<Button title="اقترح البرنامج"[^\n]*\n {3}<Txt style=\{s\.caption\}>\{nt\.SEND_NOTE\}<\/Txt>/);
  assert.match(start, /\$\{nt\.SEND_NOTE\} لا حجز ولا دفع\./);
  assert.equal(nt.SEND_NOTE, 'عند الضغط، تُرسل بيانات الرحلة الحالية لإعداد البرنامج.');
});

test('saving and account use keep their own acknowledgements', () => {
  const consent = flow.slice(flow.indexOf('function SaveConsent('),flow.indexOf('function PlanActions('));
  assert.ok(consent.includes("{accepted?'☑':'☐'} {text}"));
  assert.ok(consent.includes('onPress={()=>setAccepted(v=>!v)}'));
  const plan = flow.slice(flow.indexOf('function PlanActions('),flow.indexOf('function IncompleteProgram('));
  assert.ok(plan.includes('<SaveConsent accepted={accepted} setAccepted={setAccepted} text={rv.SAVE.consent}/>'));
  assert.ok(plan.includes('disabled={busy||!accepted||!reference.canSave} onPress={saveReference}'));
  assert.match(start, /استخدم معلوماتي المحفوظة لهذه الرحلة فقط/);
});

test('«أعدّ رحلتي» records the press on the request, so only pressed values become a body', () => {
  assert.match(start, /if\(h\.reason==='flexible'\)\{setReq\(r=>tr\.grantConsent\(r,account\)\);setStage\('flexible'\);return\}/);
  let req = tr.setField(tr.newRequest({id: 'r', now: NOW}), 'destination', 'مدريد', 'typed');
  assert.equal(tr.check(req, null).ok, true, 'no tick asked before the press');
  const rid = fx.newRequestId();
  assert.equal(fx.requestBody(req, null, rid).ok, false, 'nothing is built before the press');
  req = tr.grantConsent(req, null, NOW);
  assert.equal(fx.requestBody(req, null, rid).ok, true);
  const edited = tr.setField(req, 'destination', 'غرناطة', 'typed');
  assert.equal(fx.requestBody(edited, null, rid).ok, false, 'an edit after the press is not sent on it');
});

test('one attempt per set of sent values', () => {
  const form = {...nt.initialForm(NOW), destination: 'إسطنبول', basePlace: 'فندق'};
  const key = nt.attemptKey(form, NOW);
  for (const change of [{}, {basePlace: 'فندق '}, {destination: ' إسطنبول'}, {fixed: []}, {zone: 'Europe/Istanbul'}]) {
    assert.equal(nt.attemptKey({...form, ...change}, NOW), key);
  }
  const fixed = [{date: form.startDate, title: 'زيارة', place: 'المتحف', start: '11:00', duration: '45'}];
  for (const [k, v] of Object.entries({destination: 'مدريد', startDate: '2027-02-01', days: 4, adults: 2, children: 1, basePlace: 'آخر',
    zone: 'Europe/Madrid', mode: 'transit', start: '10:00', end: '19:00', interests: ['food'], pace: 'full', fixed})) {
    assert.notEqual(nt.attemptKey({...form, [k]: v}, NOW), key, k);
  }
  const edited = [{...fixed[0], title: 'زيارة ', duration: '045'}];
  assert.equal(nt.attemptKey({...form, fixed: edited}, NOW), nt.attemptKey({...form, fixed}, NOW));
});

test('a second press reads the same attempt back; only a refusal or new inputs start another', () => {
  const generate = flow.slice(flow.indexOf(' const generate=()=>{'), flow.indexOf(' const startOver='));
  assert.match(generate, /if\(sending\.current\)return;\n[^]*?if\(problem\)\{setError\(problem\);return\}\n {2}sending\.current=true;/);
  assert.match(generate, /if\(attempt\)return readBack\(attempt\);/);
  assert.match(flow, /if\(attempt&&!id\)/);
  assert.match(flow, /if\(\(!submitted\|\|refused\(e\)\)&&!restorePrevious\(\)\)\{forget\(\)\}/);
  assert.match(flow, /const refused=e=>e!=null&&e\.status>=400&&e\.status<500&&e\.status!==408&&e\.status!==429;/);
  const readBack = flow.slice(flow.indexOf(' const readBack=id=>{'), flow.indexOf(' const send=()=>{'));
  assert.doesNotMatch(readBack, /requestId\(|acceptJob|generate\(/, 'reading back never sends');
  assert.match(readBack, /\.catch\(\(\)=>\{setError\(api\.operatorPilot\?PILOT_PENDING:nt\.UNVERIFIED\);setStep\('basics'\)\}\)/);
});

test('only a validated change to the transmitted payload offers a separate new request', () => {
  assert.match(nt.UNVERIFIED, /لم نرسل طلبًا جديدًا/);
  const form = {...nt.initialForm(NOW), destination: 'إسطنبول', basePlace: 'فندق'};
  const key = nt.attemptKey(form, NOW);
  assert.equal(nt.changedAttempt(form, key, NOW), false);
  assert.equal(nt.changedAttempt({...form, basePlace: 'فندق '}, key, NOW), false);
  assert.equal(nt.changedAttempt({...form, destination: ''}, key, NOW), false);
  assert.equal(nt.changedAttempt(form, null, NOW), false);
  assert.equal(nt.changedAttempt({...form, adults: 2}, key, NOW), true);
  assert.equal(nt.changedAttempt({...form, adults: 2}, key, Date.parse(form.startDate+'T23:00:00Z')), false);
  const changed = flow.slice(flow.indexOf(' const startOver='), flow.indexOf(' // Reopened after'));
  assert.match(changed, /sending\.current\|\|api\.operatorPilot\|\|!attempt\|\|!nt\.changedAttempt/);
  assert.doesNotMatch(changed, /forget\(/);
});

test('a press re-checks the form first, so a stale enabled button never locks or throws', () => {
  // The day can change in the destination between the last render and the press.
  const form = {...nt.initialForm(NOW), destination: 'إسطنبول', basePlace: 'فندق'};
  const later = Date.parse(form.startDate + 'T23:00:00Z');
  assert.equal(nt.check(form, NOW), null);
  assert.ok(nt.check(form, later));
  assert.throws(() => nt.attemptKey(form, later));
  const g = flow.slice(flow.indexOf('const generate=()=>{'));
  assert.match(g, /^const generate=\(\)=>\{\n {2}if\(sending\.current\)return;\n(?: {2}\/\/[^\n]*\n)+ {2}const problem=nt\.check\(form\);\n {2}if\(problem\)\{setError\(problem\);return\}\n {2}sending\.current=true;/);
});

test('replacement fallback has no form data, nested history or extended expiry', () => {
  const old = nt.pendingRecord('11111111-1111-4111-8111-111111111111', 'Madrid', NOW);
  const current = nt.pendingRecord('22222222-2222-4222-8222-222222222222', 'Seville', NOW + 1000);
  const record = {...current, previous: {...old, previous: old, body: 'private'}};
  assert.deepEqual(nt.previousPending(record, NOW+2000), old);
  assert.equal(nt.previousPending(record, NOW+nt.PENDING_TTL_MS+1), null);
  assert.equal(nt.previousPending({...current,previous:current}, NOW+2000), null);
  assert.equal(nt.previousPending({...current,previous:{...old,requestId:'bad'}}, NOW+2000), null);
});
