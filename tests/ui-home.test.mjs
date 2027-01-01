// «البداية» and the v22 shell (owner, 14 Dec: v28): the home card per phase, and the shell wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const hm = require('../mobile/ui/home-model.cjs');
const shell = readFileSync(new URL('../mobile/ui/AppShell.js', import.meta.url), 'utf8');
const extras = readFileSync(new URL('../mobile/ui/screens/ShellExtras.js', import.meta.url), 'utf8');
const trip = (phase, startDate = '2026-12-20', endDate = '2026-12-24') => ({id: 't1', destination: 'مدريد', phase, startDate, endDate});

test('the v28 home: «وين ودّك تروح؟», six doors in order, two working today', () => {
  const v = hm.homeView({focus: null, today: '2026-12-14'});
  assert.equal(v.hero.title, 'وين ودّك تروح؟');
  assert.equal(v.trip, null);
  assert.deepEqual(hm.DOORS.map(d => d.title), ['لديّ وجهة', 'لديّ حجوزات', 'معي سيارة', 'عندي رغبات', 'حسب ميزانيتي', 'أصف رحلتي']);
  assert.deepEqual(v.doors.map(d => d.id), ['destination', 'booking']);
  assert.equal(v.soon.length, 4);
});

test('a trip card per phase, each opening where it is used', () => {
  const card = (phase, today, a, b) => hm.homeView({focus: trip(phase, a, b), today}).trip;
  const p = card('planning', '2026-12-14', null, null);
  assert.deepEqual([p.tag, p.text, p.cta, p.action], ['مسودة', 'التواريخ لم تُحدد بعد', 'استكمل البرنامج', 'program']);
  assert.equal(card('during', '2026-12-21').action, 'now');
  assert.equal(card('after', '2026-12-30').tag, 'رحلة سابقة');
  assert.equal(card('before', '2026-12-14').tag, 'السفر بعد 6 أيام');
  assert.equal(card('before', '2026-12-19').tag, 'السفر غدًا');
  assert.equal(card('before', '2026-12-20').tag, 'السفر اليوم');
  assert.equal(card('before', '2026-12-14').tripId, 't1');
});

test('the shell: «المزيد» holds «حسابي»; new trips open in «رحلاتي»; nothing starts offline', () => {
  assert.match(shell, /<ShellHeader /);
  assert.match(shell, /dest==='more'&&<MoreScreen onAccount=\{\(\)=>setDest\('account'\)\}/);
  assert.match(shell, /const startTrip=offline\|\|source\.recoveredOriginal\|\|source\.calibrationRepair\?null:\(\{stage='hub',destination=''\}=\{\}\)=>\{setNote\(''\);setProgram\(null\);setFlexTrip\(null\);setDest\('trips'\);setNewTrip\(source\.operatorPilot&&pendingRecord\?\{resume:pendingRecord\}:\{stage,destination\}\)\}/);
  assert.match(shell, /<TripStart initialStage=\{newTrip\.stage\} initialDestination=\{newTrip\.destination\?\?''\}/);
});

test('«المساعد» and «استكشف» say what works today and offer a real start, not «قريبًا» alone', () => {
  assert.match(extras, /لم تُفعّل بعد/);
  assert.match(extras, /لم يُفعّل بعد/);
  assert.match(extras, /title="ابدأ رحلة جديدة"/);
});

test('a saved flexible plan leads «البداية» only when no dated trip does', () => {
  const flexible = [{id: 'f1', title: 'إسبانيا', text: 'خطة مرنة · التواريخ لم تُحدد بعد'}];
  const v = hm.homeView({focus: null, today: '2026-12-14', flexible});
  assert.deepEqual([v.trip.tag, v.trip.title, v.trip.action, v.trip.tripId], ['خطة مرنة', 'إسبانيا', 'flexible', 'f1']);
  assert.equal(hm.homeView({focus: trip('before'), today: '2026-12-14', flexible}).trip.action, 'program');
});

test('v28: a saved plan with suggested dates says so on «البداية»', () => {
  const v = hm.homeView({focus: null, today: '2026-12-14', flexible: [{id: 'f2', title: 'مدريد وإشبيلية', text: 'تواريخ مقترحة · 22 – 25 ديسمبر', suggested: '22 – 25 ديسمبر'}]});
  assert.deepEqual([v.trip.tag, v.trip.text], ['تواريخ مقترحة', '22 – 25 ديسمبر']);
});
