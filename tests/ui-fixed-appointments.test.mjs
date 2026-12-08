// #309: fixed appointments added by hand when creating a trip.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
import {previewBookingChange} from '../server/booking-change.mjs';
const require = createRequire(import.meta.url);
const fm = require('../mobile/ui/fixed-model.cjs');
const nt = require('../mobile/ui/new-trip-model.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const now = Date.parse('2026-12-07T09:00:00Z');
const form = () => ({...nt.initialForm(now), destination: 'إسطنبول', basePlace: 'فندق السلطان', startDate: '2026-12-20', days: 3, consent: true});
const show = {title: 'عرض الدراويش', place: 'مركز هوجاباشا', date: '2026-12-21', start: '19:00', duration: '60'};

test('days to choose from are the trip days; a new appointment starts on day 1 for an hour', () => {
  assert.deepEqual(fm.dayOptions(form()).map(o => o.label), ['اليوم 1 · 20 ديسمبر', 'اليوم 2 · 21 ديسمبر', 'اليوم 3 · 22 ديسمبر']);
  assert.deepEqual(fm.blank(form()), {title: '', place: '', date: '2026-12-20', start: '', duration: '60'});
  assert.deepEqual(fm.dayOptions({...form(), startDate: ''}), []);
  assert.equal(fm.listView({...form(), startDate: ''}).canAdd, false);
});

test('the same rules as the generation request, in the traveler\'s words', () => {
  const f = form();
  assert.equal(fm.check(f, show), null);
  assert.equal(fm.check(f, {...show, title: ' '}), 'اكتب اسم الموعد.');
  assert.equal(fm.check(f, {...show, place: ''}), 'اكتب مكان الموعد.');
  assert.equal(fm.check(f, {...show, date: '2026-12-25'}), 'اختر يومًا من أيام الرحلة.');
  assert.equal(fm.check(f, {...show, start: '7pm'}), 'اكتب الوقت بصيغة 16:30.');
  assert.equal(fm.check(f, {...show, start: '19:30'}), 'يجب أن يقع الموعد بين 09:00 و20:00.');
  assert.equal(fm.check(f, {...show, start: '08:30'}), 'يجب أن يقع الموعد بين 09:00 و20:00.');
  const withShow = fm.add(f, show);
  assert.equal(fm.check(withShow, {...show, title: 'عشاء', start: '18:30'}), 'يتداخل مع «عرض الدراويش».');
  assert.equal(fm.check(withShow, {...show, title: 'عشاء', start: '18:00'}), null, 'ending as the show starts is fine');
  // No count limit (owner, 2026-12-08): 22 back-to-back half-hour appointments (more than the old 20) fill the day.
  let many = f;
  for (let i = 0; i < 22; i++) {
    const at = 540 + i * 30, hh = String(Math.floor(at / 60)).padStart(2, '0'), mm = String(at % 60).padStart(2, '0');
    const next = {...show, date: '2026-12-20', start: `${hh}:${mm}`, duration: '30', title: 'x' + i};
    assert.equal(fm.check(many, next), null, `appointment ${i + 1}`);
    many = fm.add(many, next);
  }
  assert.equal(many.fixed.length, 22);
  assert.equal(fm.listView(many).canAdd, true);
  assert.match(fm.check(many, {...show, date: '2026-12-20', start: '09:00', duration: '30', title: 'y'}), /يتداخل/, 'overlap still refused');
});

test('added appointments are sorted, removable, and reach the generation request unchanged', () => {
  let f = fm.add(form(), show);
  f = fm.add(f, {title: ' متحف ', place: 'آيا صوفيا', date: '2026-12-20', start: '10:00', duration: '90'});
  assert.deepEqual(f.fixed.map(a => a.title), ['متحف', 'عرض الدراويش']);
  const view = fm.listView(f);
  assert.deepEqual(view.items.map(i => i.when), ['اليوم 1 · 20 ديسمبر · من 10:00 إلى 11:30', 'اليوم 2 · 21 ديسمبر · من 19:00 إلى 20:00']);
  assert.match(view.note, /لا يحرّكه/);
  const body = nt.buildRequest(f, '00000000-0000-4000-8000-000000000001', now);
  assertSchema('GenerationInput', body);
  assert.deepEqual(body.fixedAppointments, [{date: '2026-12-20', title: 'متحف', place: 'آيا صوفيا', start: 600, duration: 90}, {date: '2026-12-21', title: 'عرض الدراويش', place: 'مركز هوجاباشا', start: 1140, duration: 60}]);
  assert.deepEqual(fm.remove(f, 0).fixed.map(a => a.title), ['عرض الدراويش']);
});

test('changing the dates flags appointments left outside the trip instead of dropping them', () => {
  const f = {...fm.add(form(), show), days: 1};
  const [item] = fm.listView(f).items;
  assert.equal(item.outside, 'خارج تواريخ الرحلة؛ احذفه أو عدّل التواريخ.');
  assert.equal(item.when, '21 ديسمبر · من 19:00 إلى 20:00');
  assert.ok(nt.check(f, now), 'the request is refused until it is fixed');
  assert.equal(nt.check(fm.remove(f, 0), now), null);
});

test('wiring: the basics step offers «أضف موعدًا ثابتًا»; booking-filled forms show them in the same list', () => {
  const flow = read('mobile/ui/screens/NewTripFlow.js');
  assert.match(flow, /<FixedAppointments form=\{form\} onChange=\{onChange\}\/>/);
  assert.match(flow, /\+ أضف موعدًا ثابتًا/);
  assert.ok(!flow.includes('• موعد ثابت:'), 'no second, read-only list');
});

test('preview: the generated draft keeps the fixed appointment at its time, marked fixed and not editable', () => {
  const pe = require('../mobile/ui/preview-edits.cjs');
  const sample = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const body = nt.buildRequest(fm.add(form(), show), '00000000-0000-4000-8000-000000000002', now);
  const draft = pe.generatedDraft(body, sample, new Date(now));
  const view = nt.draftView(draft, now);
  const item = view.days[1].items.find(i => i.title === 'عرض الدراويش');
  assert.deepEqual([item.time, item.fixed, item.editable], ['19:00', true, false]);
  const day = draft.model.days[1];
  const stops = day.items.filter(i => i.kind === 'activity');
  assert.ok(stops.every(i => i === stops.find(x => x.title === 'عرض الدراويش') || i.start + i.duration <= 1140 || 1200 <= i.start), 'nothing overlaps it');
  assert.equal(draft.trip.days[1].activities.find(a => a.title === 'عرض الدراويش').fixed, true);
});

// ── Part 2: on a saved trip, through booking-preview/accept (#307) ──
const {createFixedPreview} = require('../mobile/ui/preview-fixed.cjs');
const am = require('../mobile/ui/activity-model.cjs');
const dm = require('../mobile/ui/day-model.cjs');
const serverNow = Date.parse('2027-01-01T00:00:00Z');
const serverTrip = () => ({id: 'trip-s', revision: 1, routes: [], days: [{id: 'd1', date: '2027-01-02', zone: 'Europe/Madrid', start: 540, end: 1260, startPlace: 'Base', endPlace: 'Base', mode: 'walk',
  activities: [{id: 'visit', title: 'Museum', place: 'Museum', start: 600, duration: 60}]}]});
const dinner = {dayId: 'd1', title: 'عشاء', place: 'Mikla', start: '19:30', duration: '90', provider: '', reference: ''};

test('saved trip: the documented body, with or without a booking reference, accepted by the real server', () => {
  const trip = serverTrip();
  const {body} = fm.savedRequest(trip, dinner);
  assertSchema('BookingPreviewRequest', body);
  assert.deepEqual([body.provider, body.reference, body.serviceRef, body.sourceRef, body.start, body.duration], ['manual', '2027-01-02T19:30', 'appointment', 'traveler-entry:2027-01-02T19:30', 1170, 90]);
  const preview = previewBookingChange(trip, body, {now: serverNow});
  assert.equal(preview.status, 'booking_change_preview');
  const view = fm.savedPreviewView(trip, preview);
  assert.deepEqual([view.state, view.canAccept, view.text], ['ready', true, 'يُضاف «عشاء» موعدًا ثابتًا في اليوم 1 من 19:30 إلى 21:00.']);
  assert.equal(preview.proposal.next.days[0].activities.find(a => a.title === 'عشاء').fixed, true);
  const withRef = fm.savedRequest(trip, {...dinner, provider: 'OpenTable', reference: 'OT-77'}).body;
  assert.deepEqual([withRef.provider, withRef.reference], ['OpenTable', 'OT-77']);
  assert.equal(previewBookingChange(trip, withRef, {now: serverNow}).canAccept, true);
});

test('saved trip: form errors stay in the form', () => {
  const trip = serverTrip();
  assert.equal(fm.savedRequest(trip, {...dinner, title: ''}).error, 'اكتب اسم الموعد.');
  assert.equal(fm.savedRequest(trip, {...dinner, start: '25:00'}).error, 'اكتب الوقت بصيغة 16:30.');
  assert.equal(fm.savedRequest(trip, {...dinner, start: '23:30'}).error, 'اختر مدة تنتهي قبل منتصف الليل.');
  assert.equal(fm.savedRequest(trip, {...dinner, provider: 'OpenTable'}).error, 'اكتب الجهة ورقم الحجز معًا، أو اتركهما فارغين.');
  assert.equal(fm.savedRequest(trip, {...dinner, provider: 'Manual', reference: 'x'}).error, 'اكتب اسم الجهة كما في الحجز.');
  assert.equal(fm.savedRequest(trip, {...dinner, dayId: 'd9'}).error, 'اختر يومًا من أيام الرحلة.');
});

test('saved trip: overlap is shown with the activity it hits; an exact match asks to link it', () => {
  const trip = serverTrip();
  const clash = previewBookingChange(trip, fm.savedRequest(trip, {...dinner, start: '10:30', duration: '60'}).body, {now: serverNow});
  const view = fm.savedPreviewView(trip, clash);
  assert.equal(view.state, 'conflict');
  assert.equal(view.canAccept, false);
  assert.match(view.issues[0].text, /يتداخل مع نشاط آخر/);
  const match = previewBookingChange(trip, fm.savedRequest(trip, {...dinner, title: 'Museum', place: 'Museum', start: '10:00', duration: '60'}).body, {now: serverNow});
  const link = fm.savedPreviewView(trip, match);
  assert.equal(link.state, 'link');
  assert.equal(link.candidates[0].text, '«Museum» من 10:00 إلى 11:00: اجعله هو الموعد الثابت');
  const linked = previewBookingChange(trip, fm.savedRequest(trip, {...dinner, title: 'Museum', place: 'Museum', start: '10:00', duration: '60'}, 'visit').body, {now: serverNow});
  assert.equal(fm.savedPreviewView(trip, linked).text, 'يصبح «Museum» موعدًا ثابتًا في اليوم 1 من 10:00 إلى 11:00.');
  assert.equal(fm.savedError({code: 'BOOKING_LINK_MISMATCH'}), 'تغيّر النشاط المطابق؛ راجع من جديد.');
  assert.equal(fm.savedError({status: 405}), 'إضافة موعد ثابت غير متاحة من الخادم بعد.');
});

test('preview mock: add, approve, then the day and the card show «موعدك», not a booking with «manual»', () => {
  let model = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const mock = createFixedPreview(() => model, m => {model = m;});
  const form2 = {...fm.savedForm('d2'), title: 'عشاء', place: 'ميكلا', start: '20:00', duration: '90'};
  const preview = mock.post('/trips/trip-ist/booking-preview', fm.savedRequest(model, form2).body);
  assertSchema('BookingChangeResult', preview);
  assert.equal(fm.savedPreviewView(model, preview).state, 'ready');
  const accept = fm.savedAccept(model, preview);
  assertSchema('ChangeAcceptance', accept);
  mock.post('/trips/trip-ist/booking-accept', accept);
  const view = dm.dayProgramView({model, dayId: 'd2', today: '2026-12-07'});
  const card = view.items.find(i => i.title === 'عشاء');
  assert.deepEqual(card.booking, {label: 'موعدك', tone: 'neutral', detail: null});
  assert.ok(card.flags.includes('مثبّت'));
  const act = am.activityView({model, dayId: 'd2', itemId: card.id, offers: null});
  assert.equal(act.booking.title, 'موعد ثابت أدخلته');
  assert.deepEqual(act.actions, []);
  assert.ok(!JSON.stringify(act).includes('manual'));
  const overlap = mock.post('/trips/trip-ist/booking-preview', fm.savedRequest(model, {...form2, title: 'آخر', start: '20:30'}).body);
  assert.equal(fm.savedPreviewView(model, overlap).state, 'conflict');
});

test('wiring: the day offers «أضف موعدًا ثابتًا» online only, on booking-preview/accept', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.ok(shell.includes('`/trips/${tripId}/booking-preview`') && shell.includes('`/trips/${tripId}/booking-accept`'));
  assert.match(shell, /onAddFixed:open\?\(\)=>open\(\{kind:'fixed',dayId\}\):null/);
  assert.match(read('mobile/ui/screens/DayScreen.js'), /onAddFixed&&<Button/);
  assert.ok(!/BookingWorkspace|booking-form/.test(shell + read('mobile/ui/screens/FixedOnTrip.js')));
});
