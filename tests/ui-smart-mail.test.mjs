import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const mm = require('../mobile/ui/mail-model.cjs');
const pm = require('../mobile/ui/prefs-model.cjs');
const nt = require('../mobile/ui/new-trip-model.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ex = n => JSON.parse(read(`contracts/examples/proposed/${n}.json`));
const NOW = Date.parse('2026-12-06T07:00:00Z');

test('proposed examples match the #184 contract', () => {
  for (const [schema, name] of [['BookingInbox', 'booking-inbox'], ['TripGaps', 'trip-gaps'], ['MailConnectionStart', 'mail-connection-start'], ['Preferences', 'preferences']]) {
    assert.doesNotThrow(() => assertSchema(schema, ex(name)), schema);
  }
  // The check bites: an inbox without its address is rejected.
  const {address, ...broken} = ex('booking-inbox');
  assert.throws(() => assertSchema('BookingInbox', broken), /missing address/);
});

test('connections: shown only when the server reports them; testing mode explained; read-only wording', () => {
  assert.equal(mm.connectionsView({address: null, items: []}), null);
  const [gmail, outlook] = mm.connectionsView(ex('booking-inbox'), NOW);
  assert.deepEqual([gmail.connected, gmail.account, gmail.action], [true, 'm•••@gmail.com', null]);
  assert.match(gmail.status, /قراءة رسائل السفر فقط/);
  assert.match(gmail.testing, /وضع الاختبار/);
  assert.equal(gmail.synced, 'آخر مزامنة قبل 20 دقيقة');
  assert.deepEqual([outlook.connected, outlook.action], [false, 'اربط Outlook']);
  const reauth = mm.connectionsView({connections: [{...ex('booking-inbox').connections[0], status: 'needs_reauth'}]}, NOW)[0];
  assert.equal(reauth.action, 'أعد ربط Gmail');
});

test('arrivals: unlinked bookings with a suggestion become «صمّم الرحلة» cards; model extraction asks for review', () => {
  const inbox = ex('booking-inbox');
  assert.deepEqual(mm.arrivalsView(inbox).map(a => [a.id, a.title, a.review]), [['inb-flight-1', 'وصلنا حجز طيرانك', null]]);
  inbox.items[0].extracted.method = 'model_extraction';
  assert.match(mm.arrivalsView(inbox)[0].review, /راجع التواريخ/);
});

test('booking pre-fills «رحلة جديدة» (dates, zone, fixed arrival); nothing is sent until «اقترح البرنامج»; long stays are clipped', () => {
  const s = ex('booking-inbox').items[0].tripSuggestion;
  const form = mm.formFromSuggestion(s, NOW);
  assert.deepEqual([form.destination, form.startDate, form.days, form.zone, 'consent' in form, form.fromBooking], ['إسطنبول', '2027-01-15', 5, 'Europe/Istanbul', false, true]);
  assert.deepEqual(form.fixed, [{date: '2027-01-15', title: 'الوصول إلى مطار إسطنبول', place: 'إسطنبول', start: '14:00', duration: '60'}]);
  const body = nt.buildRequest({...form, basePlace: 'فندق', consent: true}, '3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f', NOW);
  assertSchema('GenerationInput', body);
  assert.equal(body.fixedAppointments.length, 1);
  assert.match(mm.formFromSuggestion({...s, endDate: '2027-01-30'}, NOW).clipped, /^الحجز 16 يومًا؛ نصمم أول 14 يومًا الآن حتى /);
  assert.equal(mm.formFromSuggestion({...s, endDate: '2027-01-28'}, NOW).clipped, null, '14 days fit (#113)');
});

test('gaps: kinds in Arabic, price with source age and «قد يتغير», links open the provider', () => {
  const [arrival, night] = mm.gapsView(ex('trip-gaps'), NOW + 2 * 3600000);
  assert.equal(arrival.title, 'لا حجز وصول');
  assert.deepEqual([arrival.options[0].kind, arrival.options[0].facts, arrival.options[0].cta], ['طيران', 'نحو 1,450 ريال', 'افتح لدى المزوّد']);
  assert.match(arrival.options[0].source, /تحقق قبل ساعتين؛ السعر قد يتغير/);
  assert.equal(night.options[1].facts, null);
  const drive = mm.gapsView({items: [{id: 'g', kind: 'arrival_missing', dayIds: [], detail: 'x', options: [{id: 'd', kind: 'drive', title: 'الرياض ← العلا', detail: '', url: null, price: null, driveMinutes: 690, distanceKm: 1062.4, source: 'Routes', retrievedAt: '2026-12-06T07:00:00Z'}]}]}, NOW)[0].options[0];
  assert.deepEqual([drive.facts, drive.cta, drive.url], ['القيادة 11 س و30 د · 1062 كم', 'افتح الطريق في الخرائط', null]);
  assert.equal(drive.warning, 'رحلة طويلة؛ خطّط لتوقف أو مبيت في الطريق.');// owner decision: no cap, warn above 6 h
  assert.equal(arrival.options[0].warning, null);
  assert.equal(mm.gapsView(null), null);
  assert.deepEqual(mm.gapsView(ex('trip-gaps'), NOW, 'd3').map(g => g.id), ['gap-night']);
  assert.deepEqual(mm.gapsView(ex('trip-gaps'), NOW, 'd2'), []);
});

test('home base: editor only when the server reports the field; payload keeps it; city required', () => {
  const prefs = ex('preferences');
  assert.equal(mm.homeBaseView(prefs).value, 'الرياض · RUH · لديك سيارة');
  const {homeBase, ...old} = prefs;
  assert.ok(homeBase);
  assert.equal(mm.homeBaseView(old), null);
  assert.ok(!('homeBase' in pm.toPayload(old)));
  assert.throws(() => pm.applyEdit(old, 'homeBase', {city: 'جدة'}), /غير مدعومة/);
  const next = pm.applyEdit(prefs, 'homeBase', {city: ' جدة ', airport: 'jed', hasCar: false});
  assert.deepEqual(next.homeBase, {city: 'جدة', airport: 'JED', hasCar: false});
  assertSchema('Preferences', next);
  assert.equal(pm.applyEdit(prefs, 'homeBase', {city: ''}).homeBase, null);
  assert.equal(pm.applyEdit(prefs, 'homeBase', {city: 'جدة', airport: 'JEDD'}).homeBase.airport, null);
});

test('UI wiring: arrivals on Trips, gaps in the day program, connections and home base in Account', () => {
  const shell = read('mobile/ui/AppShell.js'), hook = read('mobile/ui/use-mail.js');
  assert.ok(shell.includes('arrivals={mail.arrivals} onStartFrom={fromBooking}'));
  assert.ok(shell.includes('gaps={mm.gapsView(program.gaps,Date.now(),'));
  assert.ok(shell.includes('source.get(`/trips/${tripId}/gaps`).catch(()=>null)'));
  assert.ok(hook.includes('source.post(`/me/mail-connections/${p}`,{})') && hook.includes('source.delete(`/me/mail-connections/${p}`)'));
  assert.ok(read('mobile/ui/screens/AccountScreen.js').includes("onOpen?.('homeBase')"));
  assert.ok(read('mobile/ui/MailParts.js').includes('يفتح صفحة المزوّد؛ لا حجز داخل التطبيق'));
});

test('received bookings: shown even before the address is configured; reported cancellation flagged; dismissed hidden', () => {
  const inbox = {address: null, verifiedSenders: 0, status: 'not_configured', items: [
    {id: 'a', receivedAt: '2026-12-06T07:00:00Z', kind: 'flight', summary: 'تأكيد مذكور في الرسالة — RUH → IST', status: 'pending_link', sourceRef: 'mail:a', reportedState: 'reported_confirmed'},
    {id: 'b', receivedAt: '2026-12-06T06:00:00Z', kind: 'lodging', summary: 'إلغاء مذكور في الرسالة — فندق', status: 'pending_link', sourceRef: 'mail:b', reportedState: 'reported_cancelled'},
    {id: 'c', receivedAt: '2026-12-06T05:00:00Z', kind: 'other', summary: 'تعذر استخراج الحجز؛ يحتاج مراجعة', status: 'unparsed', sourceRef: 'mail:c'},
    {id: 'd', receivedAt: '2026-12-06T04:00:00Z', kind: 'other', summary: 'x', status: 'dismissed', sourceRef: 'mail:d'},
  ]};
  assertSchema('BookingInbox', inbox);
  const v = mm.receivedView(inbox);
  assert.deepEqual(v.items.map(i => [i.id, i.status, i.warn]), [['a', 'بانتظار الربط برحلة', null], ['b', 'بانتظار الربط برحلة', 'الرسالة تذكر إلغاء الحجز'], ['c', 'لم نفهمه؛ يحتاج مراجعة', null]]);
  assert.equal(mm.receivedView(inbox, 2).more, 'و1 أخرى');
  assert.equal(mm.receivedView({items: []}), null);
  assert.ok(read('mobile/ui/screens/AccountScreen.js').includes('<Received view={mail.received} onReview={mail.onReview} onUnlink={mail.onUnlink}/>'));
});

test('booking review (#220): examples valid; facts, method and missing fields in Arabic; confirm body from the chosen trip', () => {
  assertSchema('BookingReview', ex('booking-review'));
  assertSchema('BookingInbox', ex('booking-inbox'));
  const r = ex('booking-review');
  const v = mm.bookingReviewView(r);
  assert.deepEqual(v.facts.map(x => x.label), ['النوع', 'الاسم', 'المدينة', 'الدخول', 'الخروج', 'المسافرون']);
  assert.equal(v.facts[0].value, 'إقامة');
  assert.match(v.method, /المضمّنة في الرسالة/);
  assert.equal(v.unverified, null);
  assert.equal(v.preselect, 'trip-ist');
  assert.match(v.note, /لا يثبت الحجز لدى المزوّد/);
  const body = mm.confirmBody(r, 'trip-ist');
  assertSchema('BookingReviewConfirm', body);
  assert.deepEqual(body, {tripId: 'trip-ist', baseRevision: 2, reviewToken: 'a'.repeat(64), confirm: true});
  assert.throws(() => mm.confirmBody(r, 'other'), /اختر الرحلة/);
  const model = {...r, item: {...r.item, extracted: {...r.item.extracted, method: 'model_extraction', unverifiedFields: ['travelers', 'endTime']}}, trips: []};
  const mv = mm.bookingReviewView(model);
  assert.match(mv.method, /آليًا/);
  assert.equal(mv.unverified, 'لم تذكر الرسالة: عدد المسافرين، وقت النهاية.');
  assert.match(mv.empty, /لا رحلة لديك تتسع/);
  const inbox = ex('booking-inbox');
  assert.deepEqual(mm.receivedView(inbox).items.map(i => [i.id, i.reviewable]), [['inb-flight-1', true], ['inb-hotel-1', false], ['inb-hotel-2', true]]);
  assertSchema('BookingInbox', {...inbox, items: [ex('booking-review-confirmed')]});
});

test('long drive: the UI does not repeat the warning the server already put in detail (#219)', () => {
  const opt = d => mm.gapsView({items: [{id: 'g', kind: 'arrival_missing', dayIds: [], detail: 'x', options: [{id: 'd', kind: 'drive', title: 't', detail: d, url: null, price: null, driveMinutes: 660, distanceKm: 1050, source: 'Google Maps', retrievedAt: '2026-12-06T07:00:00Z'}]}]}, NOW)[0].options[0];
  assert.equal(opt('رحلة طويلة؛ خطّط لتوقف أو مبيت في الطريق. تحقق من الطقس.').warning, null);
  assert.ok(opt('تقدير المسار').warning);
});

test('#113: a booking longer than 14 days designs its first 14 with their appointments and names what is left', () => {
  const s = {destination: 'مدريد', startDate: '2027-01-15', endDate: '2027-01-30', basePlace: 'فندق', zone: 'Europe/Madrid', fixed: [
    {date: '2027-01-20', title: 'عرض أ', start: 1140, duration: 120},
    {date: '2027-01-30', title: 'عرض ب', start: 1140, duration: 120},
  ]};
  const form = mm.formFromSuggestion(s, NOW);
  assert.equal(form.days, 14);
  assert.deepEqual(form.fixed.map(x => x.title), ['عرض أ'], 'the appointment inside the designed part stays');
  assert.match(form.clipped, /الحجز 16 يومًا؛ نصمم أول 14 يومًا الآن حتى الخميس 28 يناير/);
  assert.match(form.clipped, /لم تُصمَّم بعد، وتبقى في حجزك كما هي/, 'not presented as the whole trip; nothing dropped from the booking');
  assert.match(form.clipped, /مواعيد ثابتة خارج هذا الجزء: «عرض ب» السبت 30 يناير/);
  assert.equal(nt.check({...form, consent: true, interests: ['art']}, NOW), null, 'the form is valid as prepared');
});

test('booked appointments widen the day: an evening show no longer breaks the form; past midnight is named', () => {
  const s = {destination: 'مدريد', startDate: '2027-01-15', endDate: '2027-01-17', basePlace: 'فندق', zone: 'Europe/Madrid', fixed: [
    {date: '2027-01-15', title: 'جولة فجر', start: 420, duration: 60},
    {date: '2027-01-16', title: 'عرض مسائي', start: 1140, duration: 120},
    {date: '2027-01-17', title: 'حفل متأخر', start: 1380, duration: 120},
  ]};
  const form = mm.formFromSuggestion(s, NOW);
  assert.deepEqual([form.start, form.end], ['07:00', '21:00']);
  assert.deepEqual(form.fixed.map(x => x.title), ['جولة فجر', 'عرض مسائي']);
  assert.match(form.overnight, /يمتد إلى منتصف الليل أو بعده فلم نضفه إلى البرنامج، ويبقى في حجزك بوقته: «حفل متأخر»/);
  assert.equal(form.clipped, null);
  assert.equal(nt.check({...form, consent: true, interests: ['art']}, NOW), null);
});

test('#459 review: an appointment ending exactly at midnight is named, not shortened, and never breaks the form', () => {
  const base = {destination: 'مدريد', startDate: '2027-01-15', endDate: '2027-01-16', basePlace: 'فندق', zone: 'Europe/Madrid'};
  const cases = [
    [{date: '2027-01-15', title: 'حتى منتصف الليل', start: 1380, duration: 60}, false],
    [{date: '2027-01-15', title: 'بعد منتصف الليل', start: 1380, duration: 90}, false],
    [{date: '2027-01-15', title: 'قبيل منتصف الليل', start: 1380, duration: 59}, true],
  ];
  for (const [appointment, scheduled] of cases) {
    const form = mm.formFromSuggestion({...base, fixed: [appointment]}, NOW);
    assert.equal(nt.check({...form, consent: true, interests: ['art']}, NOW), null, `${appointment.title}: the form is valid`);
    assert.equal(form.fixed.length, scheduled ? 1 : 0, appointment.title);
    if (scheduled) {
      assert.deepEqual([form.fixed[0].start, form.fixed[0].duration, form.end], ['23:00', '59', '23:59'], 'kept exactly as booked');
    } else {
      assert.match(form.overnight, new RegExp(`ويبقى في حجزك بوقته: «${appointment.title}»`));
      assert.equal(form.end, '20:00', 'the day is not stretched for an appointment it does not schedule');
    }
  }
});

test('an obsolete suggestion cannot start a trip after cancellation, linking or duplication', () => {
  const flight = ex('booking-inbox').items[0];
  for (const patch of [{reportedState:'reported_cancelled'}, {duplicateOf:'previous'}, {status:'linked'}, {kind:'unknown'}]) {
    const item = {...flight,...patch};
    assert.equal(mm.canStartFromBooking(item),false);
    assert.equal(mm.bookingForm(item,NOW),null);
    assert.deepEqual(mm.arrivalsView({items:[item,flight]}).map(a=>a.id),[flight.id]);
  }
});

test('an itinerary suggestion cannot establish a missing flight arrival time', () => {
  const flight = ex('booking-inbox').items[0];
  assert.equal(mm.bookingForm(undefined,NOW),null);
  assert.match(mm.bookingForm(flight,NOW).timeReview,/وقت الوصول غير متحقق/);
  const midnight = {...flight,extracted:{...flight.extracted,startTime:0}};
  assert.match(mm.bookingForm(midnight,NOW).timeReview,/وقت الوصول غير متحقق/);
  const matching = {...midnight,tripSuggestion:{...flight.tripSuggestion,fixed:[{...flight.tripSuggestion.fixed[0],start:0}]}};
  assert.equal(mm.bookingForm(matching,NOW).timeReview,undefined);
  const uncertain = {...matching,extracted:{...matching.extracted,unverifiedFields:['startTime']}};
  assert.match(mm.bookingForm(uncertain,NOW).timeReview,/وقت الوصول غير متحقق/);
  assert.equal('consent' in mm.bookingForm(flight,NOW),false);
});

test('booking warning follows only the suggested slots, even if a personal appointment sorts first', () => {
  const fixed = require('../mobile/ui/fixed-model.cjs');
  const flight = ex('booking-inbox').items[0];
  const form = mm.bookingForm(flight,NOW);
  const request = nt.buildRequest({...form,basePlace:'فندق',consent:true},'3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f',NOW);
  assertSchema('GenerationInput',request);
  assert.equal(Object.hasOwn(request.fixedAppointments[0],'reviewBookingTime'),false);
  const both = fixed.add(form,{date:form.startDate,title:'متحف',place:'متحف',start:'10:00',duration:'60'});
  assert.equal(fixed.remove(both,0).timeReview,form.timeReview);
  const edited = fixed.remove(both,1);
  assert.equal(edited.timeReview,undefined);
  assert.deepEqual(edited.fixed.map(slot=>slot.title),['متحف']);
  assert.match(mm.bookingForm(flight,NOW).timeReview,/وقت الوصول غير متحقق/);
  assert.equal(flight.tripSuggestion.fixed.length,1);
});

test('a matching arrival does not hide a second unverified appointment', () => {
  const fixed = require('../mobile/ui/fixed-model.cjs');
  const flight = ex('booking-inbox').items[0];
  flight.extracted.startTime = 840;
  flight.tripSuggestion.fixed.push({date:'2027-01-19',title:'العودة',start:960,duration:60});
  const form = mm.bookingForm(flight,NOW);
  const ordinary = fixed.add(form,{date:form.startDate,title:'متحف',place:'متحف',start:'10:00',duration:'60'});
  assert.deepEqual(fixed.listView(ordinary).items.filter(row=>row.reviewBookingTime).map(row=>row.title),['العودة']);
  assert.equal(fixed.remove(ordinary,2).timeReview,undefined);
});
