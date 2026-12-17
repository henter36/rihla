// «ابدأ من أي شيء» (#583): the request behind the approved start screen (unified-trip-start.html
// v1.1). Each test maps to an owner decision or to GPT's acceptance criteria (#583, 7665437848).
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const m = require('../mobile/ui/trip-request-model.cjs');

const NOW = Date.parse('2026-12-13T08:00:00Z');
const RID = '3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f';
const ACCOUNT = {origin: 'الرياض', adults: 2, children: 1, ages: [7]};
const BOOKING = {id: 'B-1', kind: 'flight', city: 'مدريد', country: 'إسبانيا', from: 'الرياض', start: '2026-12-20', end: '2026-12-25', adults: 2, children: 1};
const fresh = () => m.newRequest({id: 'trip-1', now: NOW});
const withDest = (d = 'إسبانيا') => m.setField(fresh(), 'destination', d);
const consented = (r, a = ACCOUNT) => m.grantConsent(r, a, NOW);

test('destination is the only required value; time is optional and never defaulted', () => {
  const r = withDest();
  const c = m.check(consented(r), ACCOUNT);
  assert.equal(c.ok, true);
  assert.equal(c.kind, 'flexible');
  assert.equal(m.timing(r).text, 'موعد مرن');
  assert.deepEqual(m.check(consented(fresh()), ACCOUNT).errors.map(e => e.key), ['destination']);
});

test('time: no date, one date, two dates, same day, nine days, reversed', () => {
  const at = w => m.timing(m.setField(withDest(), 'when', w));
  assert.equal(at({mode: 'dates', start: '2027-01-14'}).kind, 'flexible');
  assert.equal(at({mode: 'dates', start: '2027-01-14'}).text, 'من 14 يناير، والمدة مرنة');
  assert.equal(at({mode: 'dates', end: '2027-01-20'}).anchor, 'end');
  const six = at({mode: 'dates', start: '2026-12-20', end: '2026-12-25'});
  assert.deepEqual([six.kind, six.days, six.nights, six.text], ['dated', 6, 5, '20 ديسمبر – 25 ديسمبر · 6 أيام و5 ليالٍ']);
  const one = at({mode: 'dates', start: '2027-01-14', end: '2027-01-14'});
  assert.deepEqual([one.kind, one.nights, one.text], ['dated', 0, '14 يناير · يوم واحد']);
  assert.equal(at({mode: 'dates', start: '2027-01-01', end: '2027-01-09'}).text, '1 يناير – 9 يناير · 9 أيام و8 ليالٍ');
  assert.equal(at({mode: 'dates', start: '2027-01-14', end: '2027-01-10'}).kind, 'invalid');
  assert.equal(at({mode: 'month', month: 'يناير', length: 'أسبوع'}).text, 'أسبوع في يناير');
  // a same-day trip is accepted, with a warning instead of a silent promise
  const day = consented(m.setField(withDest(), 'when', {mode: 'dates', start: '2027-01-14', end: '2027-01-14'}));
  assert.equal(m.check(day, ACCOUNT).ok, true);
  assert.match(m.check(day, ACCOUNT).warnings[0], /يوم واحد/);
});

test('holidays keep their own name, length and source; dated only when the period is known', () => {
  const term = {id: 'term', name: 'عطلة نهاية الفصل', days: 5, source: 'التقويم الرسمي'};
  const summer = {id: 'summer', name: 'الصيف', days: 30};
  assert.equal(m.timing(m.setField(withDest(), 'when', {mode: 'holiday', holiday: term})).text, 'عطلة نهاية الفصل · 5 أيام');
  assert.equal(m.timing(m.setField(withDest(), 'when', {mode: 'holiday', holiday: summer})).text, 'الصيف · 30 يومًا');
  // #614: known bounds stay a window to travel within; only the traveller's own dates are dated.
  const at = holiday => m.timing(m.setField(withDest(), 'when', {mode: 'holiday', holiday}, 'holiday'));
  const known = at({...term, start: '2027-03-21', end: '2027-03-25'});
  assert.equal(known.kind, 'flexible');
  assert.equal(known.anchor, 'holiday');
  assert.deepEqual([known.holiday.start, known.holiday.end, known.holiday.days], ['2027-03-21', '2027-03-25', 5]);
  assert.match(known.text, /^عطلة نهاية الفصل \(.+ – .+\) · 5 أيام$/);
  const opens = at({...term, start: '2027-03-21'});
  assert.deepEqual([opens.kind, opens.holiday.start, opens.holiday.end], ['flexible', '2027-03-21', null]);
  assert.match(opens.text, /\(من /);
  const closes = at({...term, end: '2027-03-25'});
  assert.deepEqual([closes.kind, closes.holiday.start, closes.holiday.end], ['flexible', null, '2027-03-25']);
  assert.match(closes.text, /\(حتى /);
  assert.equal(at({...term, start: '2027-03-25', end: '2027-03-21'}).kind, 'invalid');
  const req = consented(m.setField(withDest(), 'when', {mode: 'holiday', holiday: {...term, start: '2027-03-21', end: '2027-03-25'}}, 'holiday'));
  assert.equal(m.check(req, ACCOUNT).kind, 'flexible');
  assert.equal(m.toGenerationInput(req, ACCOUNT, {requestId: 'r', basePlace: 'x', zone: 'Europe/Madrid', mode: 'walk'}).reason, 'flexible_needs_contract');
  // The traveller's own two dates remain a dated trip.
  assert.equal(m.timing(m.setField(withDest(), 'when', {mode: 'dates', start: '2027-03-21', end: '2027-03-25'})).kind, 'dated');
  assert.throws(() => m.setField(withDest(), 'when', {mode: 'holiday', holiday: {id: 'x'}}), /الإجازة/);
});

test('no profile, declined context, edited origin and party: each value says where it came from', () => {
  const r = withDest();
  const none = m.understanding(r, null);
  assert.deepEqual([none.origin.text, none.origin.missing, none.party.text, none.party.missing], ['مدينتك؟', true, 'بالغ', true]);
  const acc = m.understanding(r, ACCOUNT);
  assert.deepEqual([acc.origin.text, acc.origin.source, acc.party.text], ['الرياض', 'من حسابك', 'بالغان وطفل (7 سنوات)']);
  const declined = m.useAccount(r, false);
  assert.equal(m.understanding(declined, ACCOUNT).origin.text, 'مدينتك؟');
  assert.equal(m.consentView(consented(declined), ACCOUNT).text.includes('معلوماتي المحفوظة'), false);
  const edited = m.setField(m.setField(m.setField(r, 'origin', 'جدة'), 'children', 2), 'ages', [7, 4]);
  const u = m.understanding(edited, ACCOUNT);
  assert.deepEqual([u.origin.text, u.origin.source, u.party.text], ['جدة', 'أدخلته', 'بالغان وطفلان (7، 4)']);
  assert.throws(() => m.setField(r, 'adults', 0), /البالغين/);
});

test('consent covers values, not categories: changing Spain to Japan needs consent again', () => {
  const r = consented(withDest('إسبانيا'));
  assert.equal(m.consentView(r, ACCOUNT).valid, true);
  for (const change of [
    x => m.setField(x, 'destination', 'اليابان'),
    x => m.setField(x, 'when', {mode: 'dates', start: '2027-01-14'}),
    x => m.setField(x, 'adults', 3),
    x => m.setField(x, 'budget', 'نحو 20 ألف'),
    x => m.setField(x, 'pace', 'calm'),
    x => m.setField(x, 'noCar', true),
    x => m.applyAssistant(x, 'أبي إسبانيا', {fields: {}}),
  ]) {
    const v = m.consentView(change(r), ACCOUNT);
    assert.deepEqual([v.valid, v.changed], [false, true]);
  }
  // an unrelated account change after consent also counts: the values sent changed
  assert.equal(m.consentView(r, {...ACCOUNT, origin: 'الدمام'}).valid, false);
  assert.match(m.consentView(m.setField(r, 'pace', 'calm'), ACCOUNT).text, /تفضيلات الرحلة/);
});

test('booking is a fact: attaching keeps the wish and shows the conflict, origin and party included', () => {
  let r = m.setField(m.setField(withDest('جورجيا'), 'when', {mode: 'dates', start: '2027-01-10', end: '2027-01-15'}), 'origin', 'جدة');
  r = m.attachBooking(r, BOOKING);
  assert.equal(r.fields.destination.value, 'جورجيا', 'wish kept');
  assert.equal(r.fields.when.value.start, '2027-01-10', 'wish kept');
  assert.deepEqual(m.conflicts(r).map(c => c.key), ['destination', 'when', 'origin']);
  assert.equal(m.effective(r, ACCOUNT).origin.value, 'الرياض', 'the fact is what is planned');
  assert.equal(m.check(consented(r), ACCOUNT).ok, false);
  // party changed after attaching
  r = m.setField(r, 'adults', 3);
  assert.ok(m.conflicts(r).some(c => c.key === 'adults' && c.wish === 3 && c.fact === 2));
  // settle each: add the booked city to the wish, accept the booking's facts
  r = m.resolveConflict(r, 'destination', 'add');
  assert.equal(r.fields.destination.value, 'جورجيا ومدريد');
  for (const k of ['when', 'origin', 'adults']) r = m.resolveConflict(r, k, 'fact');
  assert.deepEqual(m.conflicts(r), []);
  assert.equal(m.timing(r).kind, 'dated');
  assert.equal(m.check(consented(r), ACCOUNT).ok, true);
});

test('detaching a booking from a plan does not cancel it at the provider', () => {
  const r = m.detachBooking(m.attachBooking(withDest(), BOOKING));
  assert.equal(r.booking, null);
  assert.deepEqual(r.detachedBookings, [{id: 'B-1', note: 'فُصل عن الخطة؛ لم يُلغَ لدى المورد'}]);
  assert.equal(m.timing(r).kind, 'flexible', 'the booking dates leave with it');
});

test('assistant: messages accumulate, an explicit correction replaces, typed values win', () => {
  let r = m.applyAssistant(fresh(), 'أبي إسبانيا', {fields: {destination: 'إسبانيا'}});
  r = m.applyAssistant(r, 'أسبوع في يناير', {fields: {when: {mode: 'month', month: 'يناير', length: 'أسبوع'}}});
  assert.equal(r.fields.destination.value, 'إسبانيا', 'not dropped by the second message');
  assert.equal(m.timing(r).text, 'أسبوع في يناير');
  assert.deepEqual(r.transcript.map(x => x.text), ['أبي إسبانيا', 'أسبوع في يناير']);
  r = m.applyAssistant(r, 'لا، البرتغال', {fields: {destination: 'البرتغال'}, corrections: ['destination']});
  assert.equal(r.fields.destination.value, 'البرتغال');
  r = m.setField(r, 'adults', 4);
  r = m.applyAssistant(r, 'أنا وزوجتي', {fields: {adults: 2}});
  assert.equal(r.fields.adults.value, 4, 'a passing mention does not override a typed value');
  r = m.applyAssistant(r, 'نحن اثنان فقط', {fields: {adults: 2}, corrections: ['adults']});
  assert.equal(r.fields.adults.value, 2);
  assert.equal(m.understanding(r, ACCOUNT).destination.source, 'مما كتبت');
});

test('assistant service request asks only what is missing; discovery needs no destination', () => {
  const ask = i => m.assistantAsks(m.applyAssistant(fresh(), 'طلب', {intent: i})).ask;
  assert.deepEqual(ask({kind: 'service', service: 'hotel'}), ['city', 'date']);
  assert.deepEqual(ask({kind: 'service', service: 'hotel', city: 'مدريد', date: '2026-12-20'}), []);
  assert.deepEqual(ask({kind: 'service', service: 'restaurant', city: 'مدريد'}), ['date']);
  assert.deepEqual(ask({kind: 'service'}), ['service', 'city', 'date']);
  assert.deepEqual(ask({kind: 'discover'}), []);
  const svc = consented(m.applyAssistant(fresh(), 'أريد حجز فندق', {intent: {kind: 'service', service: 'hotel'}}));
  assert.equal(m.check(svc, ACCOUNT).errors.some(e => e.key === 'destination'), false, 'no full plan forced');
  assert.match(m.assistantAsks(svc).note, /دون تفويضك/);
});

test('chosen places enter the request; none chosen is refused', () => {
  const r = m.setPlaces(fresh(), ['قصر الحمراء', 'منظر سان نيكولاس'], 'غرناطة', 'inspiration');
  assert.deepEqual(r.places, ['قصر الحمراء', 'منظر سان نيكولاس']);
  assert.equal(m.understanding(r, ACCOUNT).destination.source, 'من الإلهام');
  assert.ok(m.understanding(r, ACCOUNT).extras.includes('مكانان مختاران'));
  assert.match(m.consentView(r, ACCOUNT).text, /الأماكن المختارة/);
  assert.throws(() => m.setPlaces(fresh(), [], 'غرناطة', 'inspiration'), /مكانًا واحدًا/);
  assert.equal(m.setField(fresh(), 'destination', 'إسبانيا وفرنسا والبرتغال').fields.destination.value, 'إسبانيا وفرنسا والبرتغال', 'several countries are one request');
});

test('trips are kept by id: two trips to Spain stay two; resume never regenerates', () => {
  const a = m.setField(withDest(), 'when', {mode: 'month', month: 'يناير'});
  const b = m.setField(m.newRequest({id: 'trip-2', now: NOW}), 'destination', 'إسبانيا');
  let trips = m.saveTrip([], a, ACCOUNT, {now: NOW});
  trips = m.saveTrip(trips, b, ACCOUNT, {now: NOW});
  assert.deepEqual(trips.map(t => t.id).sort((p, q) => p.localeCompare(q)), ['trip-1', 'trip-2']);
  trips = m.saveTrip(trips, m.setField(a, 'when', {mode: 'month', month: 'فبراير'}), ACCOUNT, {now: NOW});
  assert.equal(trips.length, 2, 'update, not a third trip');
  assert.equal(trips.find(t => t.id === 'trip-1').version, 2);
  trips = m.saveTrip(trips, a, ACCOUNT, {as: 'copy', newId: 'trip-3', now: NOW});
  assert.equal(trips.length, 3);
  const r = m.resumeTrip(trips, 'trip-2');
  assert.equal(r.generate, false);
  assert.equal(r.request.consent, null, 'consent is not carried into a resumed request');
});

test('a saved trip keeps the account values it used, even after the account changes', () => {
  const trips = m.saveTrip([], withDest(), ACCOUNT, {now: NOW});
  const back = m.resumeTrip(trips, 'trip-1').request;
  const changed = {origin: 'الدمام', adults: 1, children: 0, ages: []};
  assert.equal(m.understanding(back, changed).origin.text, 'الرياض');
  assert.equal(m.understanding(back, changed).party.text, 'بالغان وطفل (7 سنوات)');
  // a trip saved without the account stays without it
  const off = m.resumeTrip(m.saveTrip([], m.useAccount(withDest(), false), ACCOUNT, {now: NOW}), 'trip-1').request;
  assert.equal(m.understanding(off, ACCOUNT).origin.text, 'مدينتك؟');
});

test('flexible to dated keeps the request id, places, booking and sources', () => {
  let r = m.setPlaces(fresh(), ['قصر الحمراء'], 'غرناطة', 'inspiration');
  r = m.setField(r, 'pace', 'calm');
  const before = r.id;
  r = m.setField(r, 'when', {mode: 'dates', start: '2027-01-10', end: '2027-01-14'});
  assert.equal(r.id, before);
  assert.deepEqual(r.places, ['قصر الحمراء']);
  assert.equal(m.timing(r).kind, 'dated');
  assert.equal(r.fields.destination.source, 'inspiration');
});

test('current contract: only dated requests with lodging, zone and mode are sent; flexible waits', () => {
  const flex = consented(withDest());
  assert.deepEqual([m.toGenerationInput(flex, ACCOUNT, {requestId: RID}).ok, m.toGenerationInput(flex, ACCOUNT, {requestId: RID}).reason], [false, 'flexible_needs_contract']);
  const dated = consented(m.setField(withDest('مدريد'), 'when', {mode: 'dates', start: '2026-12-20', end: '2026-12-25'}));
  const gap = m.toGenerationInput(dated, ACCOUNT, {requestId: RID});
  assert.deepEqual([gap.reason, gap.missing], ['contract_requires', ['basePlace', 'zone', 'mode']]);
  const ok = m.toGenerationInput(dated, ACCOUNT, {requestId: RID, basePlace: 'فندق اصطناعي', zone: 'Europe/Madrid', mode: 'walk'});
  assert.equal(ok.ok, true);
  assertSchema('GenerationInput', ok.body);
  assert.deepEqual(ok.body.travelers, {adults: 2, children: 1});
  assert.equal(m.toGenerationInput(m.newRequest({id: 'x', now: NOW}), ACCOUNT, {requestId: RID}).reason, 'invalid', 'no destination, no request');
});

test('account comes from saved preferences only: home city and usual travelers', () => {
  assert.equal(m.accountFromPrefs(null), null);
  assert.equal(m.accountFromPrefs({travelers: null}), null);
  assert.deepEqual(m.accountFromPrefs({homeBase: {city: 'الرياض'}, travelers: {adults: 2, children: 1}}), {origin: 'الرياض', adults: 2, children: 1, ages: []});
  assert.deepEqual(m.accountFromPrefs({travelers: {adults: 3, children: 0}}), {origin: null, adults: 3, children: 0, ages: []});
});

test('a dated request continues in the current form with what was given; nothing asked twice', () => {
  const base = {destination: '', startDate: '2027-01-01', days: 3, adults: 1, children: 0, basePlace: '', consent: false};
  const flex = m.toNewTripForm(withDest(), ACCOUNT, base, 14);
  assert.deepEqual([flex.ok, flex.reason], [false, 'flexible']);
  const dated = m.setField(withDest('مدريد'), 'when', {mode: 'dates', start: '2026-12-20', end: '2026-12-25'});
  const h = m.toNewTripForm(dated, ACCOUNT, base, 14);
  assert.equal(h.ok, true);
  assert.deepEqual([h.form.destination, h.form.startDate, h.form.days, h.form.adults, h.form.children, h.form.consent], ['مدريد', '2026-12-20', 6, 2, 1, false]);
  const long = m.toNewTripForm(m.setField(withDest(), 'when', {mode: 'dates', start: '2027-01-01', end: '2027-01-20'}), ACCOUNT, base, 14);
  assert.deepEqual([long.ok, long.reason], [false, 'too_long']);
  assert.match(long.text, /14 يومًا/);
});
