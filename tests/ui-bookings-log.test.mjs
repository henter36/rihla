// #310: «حجوزاتي» — one list of the trip's bookings; record a change or a cancellation the provider
// reported (booking-preview/accept, #307); a mail booking already registered is never a second copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema, assertCurrentResponse} from './contract-response-check.mjs';
import {previewBookingChange} from '../server/booking-change.mjs';
const require = createRequire(import.meta.url);
const bm = require('../mobile/ui/bookings-model.cjs');
const fm = require('../mobile/ui/fixed-model.cjs');
const mm = require('../mobile/ui/mail-model.cjs');
const {createFixedPreview} = require('../mobile/ui/preview-fixed.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const sample = () => JSON.parse(read('contracts/examples/current/trip-model.json'));
const AT = '2026-12-07T06:00:00.000Z';

function withDinner() {
  let model = sample();
  const mock = createFixedPreview(() => model, m => {model = m;});
  const add = fm.savedRequest(model, {...fm.savedForm('d2'), title: 'عشاء', place: 'ميكلا', start: '20:00', duration: '90'}).body;
  mock.post('/trips/trip-ist/booking-accept', fm.savedAccept(model, mock.post('/trips/trip-ist/booking-preview', add)));
  const withRef = fm.savedRequest(model, {...fm.savedForm('d1'), title: 'متحف', place: 'توبكابي', start: '18:00', duration: '60', provider: 'Museum Pass', reference: 'MP-9'}).body;
  mock.post('/trips/trip-ist/booking-accept', fm.savedAccept(model, mock.post('/trips/trip-ist/booking-preview', withRef)));
  return {mock, get model() { return model; }};
}

test('the list: every booking with its services, status and source; old records say why they cannot change', () => {
  const t = withDinner();
  const v = bm.listView(t.model);
  assert.deepEqual(v.bookings.map(b => b.heading), ['example-tickets · المرجع EX-1001', 'موعد أدخلته', 'museum pass · المرجع MP-9']);
  const [tour] = v.bookings[0].services;
  assert.deepEqual([tour.title, tour.status, tour.canUpdate, tour.canCancel], ['جولة بحرية في البوسفور', 'مؤكد', false, false]);
  assert.equal(tour.reason, 'سُجّل قبل حفظ مرجع الخدمة؛ لا يُعدَّل من هنا بعد.');
  const [dinner] = v.bookings[1].services;
  assert.deepEqual([dinner.when, dinner.status, dinner.source, dinner.cancelLabel, dinner.canUpdate], ['اليوم 2 · 20 ديسمبر · من 20:00 إلى 21:30', 'ثابت', null, 'احذف الموعد', true]);
  assert.equal(v.bookings[2].services[0].cancelLabel, 'سجّل إلغاءً');
  assert.equal(v.note, 'تسجيل الإلغاء هنا لا يلغي الحجز عند المزود.');
  assert.match(bm.listView({...sample(), bookings: []}).empty, /لا حجوزات/);
});

test('record a change: the documented body, before/after on the day, then the day shows the new time', () => {
  const t = withDinner();
  const museum = bm.listView(t.model).bookings[2].services[0];
  const form = bm.updateForm(t.model, museum.activityId);
  assert.deepEqual(form, {dayId: 'd1', start: '18:00', duration: '60'});
  assert.equal(bm.updateRequest(t.model, museum.activityId, form, AT).error, 'لم يتغير اليوم أو الوقت أو المدة.');
  assert.equal(bm.updateRequest(t.model, museum.activityId, {...form, start: '7pm'}, AT).error, 'اكتب الوقت بصيغة 16:30.');
  const {body} = bm.updateRequest(t.model, museum.activityId, {...form, dayId: 'd3', start: '17:00'}, AT);
  assertSchema('BookingPreviewRequest', body);
  assert.deepEqual([body.provider, body.reference, body.serviceRef, body.status, body.dayId, body.start, body.sourceRef], ['museum pass', 'MP-9', 'appointment', 'confirmed', 'd3', 1020, `traveler-report:${AT}`]);
  const preview = t.mock.post('/trips/trip-ist/booking-preview', body);
  assertCurrentResponse('bookingPreview', 200, preview);
  const view = bm.changePreviewView(t.model, preview);
  assert.deepEqual(view.lines, ['قبل: اليوم 1 من 18:00 إلى 19:00', 'بعد: اليوم 3 من 17:00 إلى 18:00']);
  assert.equal(view.canAccept, true);
  t.mock.post('/trips/trip-ist/booking-accept', fm.savedAccept(t.model, preview));
  assert.match(bm.listView(t.model).bookings[2].services[0].when, /^اليوم 3 · 21 ديسمبر · من 17:00 إلى 18:00$/);
});

test('record a cancellation: always says it does not cancel at the provider; the service shows «ملغى»', () => {
  const t = withDinner();
  const museum = bm.listView(t.model).bookings[2].services[0];
  const {body} = bm.cancelRequest(t.model, museum.activityId, AT);
  assertSchema('BookingPreviewRequest', body);
  assert.equal(body.dayId, undefined);
  const preview = t.mock.post('/trips/trip-ist/booking-preview', body);
  const view = bm.changePreviewView(t.model, preview);
  assert.deepEqual(view.lines, ['قبل: اليوم 1 من 18:00 إلى 19:00', 'بعد: يُزال من البرنامج']);
  assert.equal(view.note, bm.LOCAL_ONLY);
  t.mock.post('/trips/trip-ist/booking-accept', fm.savedAccept(t.model, preview));
  const after = bm.listView(t.model).bookings[2].services[0];
  assert.deepEqual([after.status, after.canUpdate, after.canCancel, after.title], ['ملغى', false, false, 'خدمة ملغاة']);
  // A manual appointment is removed, not «cancelled at a provider».
  const dinner = bm.listView(t.model).bookings[1].services[0];
  const p2 = t.mock.post('/trips/trip-ist/booking-preview', bm.cancelRequest(t.model, dinner.activityId, AT).body);
  assert.notEqual(bm.changePreviewView(t.model, p2, true).note, bm.LOCAL_ONLY);
});

test('the real server accepts the same update and cancellation bodies', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const trip = {id: 't', revision: 1, routes: [], days: [{id: 'd1', date: '2027-01-02', zone: 'Europe/Madrid', start: 540, end: 1260, startPlace: 'Base', endPlace: 'Base', mode: 'walk', activities: []},
    {id: 'd2', date: '2027-01-03', zone: 'Europe/Madrid', start: 540, end: 1260, startPlace: 'Base', endPlace: 'Base', mode: 'walk', activities: []}]};
  const add = fm.savedRequest(trip, {dayId: 'd1', title: 'Museum', place: 'Museum', start: '18:00', duration: '60', provider: 'Museum Pass', reference: 'MP-9'}).body;
  const saved = {...previewBookingChange(trip, add, {now}).proposal.next, revision: 2};
  const [activity] = saved.days[0].activities;
  // The server's own model shape for what the list needs.
  const model = {revision: 2, days: saved.days.map(d => ({id: d.id, date: d.date, items: d.activities.map(a => ({...a, kind: 'booking', activityId: a.id}))})),
    bookings: [{id: 'b', provider: 'museum pass', reference: 'MP-9', status: 'imported_confirmation', services: [{id: 's', activityId: activity.id, dayId: 'd1', evidence: 'user_reported', status: 'imported_confirmation', serviceRef: 'appointment', serviceType: 'activity', sourceIds: []}], sourceIds: []}]};
  const update = previewBookingChange(saved, bm.updateRequest(model, activity.id, {dayId: 'd2', start: '17:00', duration: '60'}, AT).body, {now});
  assert.deepEqual([update.kind, update.canAccept], ['update', true]);
  const cancel = previewBookingChange(saved, bm.cancelRequest(model, activity.id, AT).body, {now});
  assert.deepEqual([cancel.kind, cancel.canAccept, cancel.providerMutation], ['cancel', true, false]);
});

test('a mail booking already registered shows «مطابق لحجز مسجّل» and offers no second link or trip', () => {
  const inbox = JSON.parse(read('contracts/examples/proposed/booking-inbox-duplicate.json'));
  assertSchema('BookingInbox', inbox);
  const v = mm.receivedView(inbox);
  assert.equal(v.items[0].status, 'مطابق لحجز مسجّل في رحلتك؛ لن يُضاف مرة ثانية');
  assert.equal(v.items[0].reviewable, false);
  assert.deepEqual(mm.arrivalsView({items: [{...inbox.items[0], tripSuggestion: {destination: 'x'}}]}), []);
});

test('wiring: «حجوزاتي» opens from the day online, on booking-preview/accept', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.match(shell, /if\(sheet\.kind==='bookings'\)return <BookingsScreen model=\{program\.model\} api=\{bookingChangeApi\(source,program\.tripId\)\}/);
  assert.match(shell, /onBookings:open\?\(\)=>open\(\{kind:'bookings'\}\):null/);
  assert.match(read('mobile/ui/screens/DayScreen.js'), /onBookings&&bookings>0&&<Card/);
  const screen = read('mobile/ui/screens/BookingsScreen.js');
  assert.match(screen, /bm\.changePreviewView/);
  assert.ok(!/BookingWorkspace|booking-form/.test(screen + shell));
});
