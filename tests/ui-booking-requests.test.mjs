import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const brm = require('../mobile/ui/booking-request-model.cjs');
const {createBookingPreview} = require('../mobile/ui/preview-booking.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ex = n => JSON.parse(read(`contracts/examples/proposed/${n}.json`));
const model = JSON.parse(read('contracts/examples/current/trip-model.json'));
const day2 = model.days.find(d => d.id === 'd2');
const lunch = day2.items.find(i => i.activityId === 'a-lunch');

test('proposed booking-request examples match the #196 contract', () => {
  assertSchema('BookingRequestList', ex('booking-requests'));
  for (const n of ['booking-request-draft', 'booking-request-approved', 'booking-request-cancelled']) assertSchema('BookingRequestView', ex(n));
  const create = brm.buildCreate(brm.initialForm({list: ex('booking-requests'), activityId: 'a-lunch', item: lunch, day: day2}), 2);
  assert.ok(create.error, 'no price → no request');
});

test('activity card: «اطلب الحجز عنّي» only for activities with a verified recipient', () => {
  const list = ex('booking-requests');
  const entry = brm.activityBooking(list, 'a-lunch');
  assert.equal(entry.state, 'can_request');
  assert.match(entry.note, /بعد اعتمادك/);
  assert.match(entry.note, /لا دفع ولا مشاركة لبياناتك/);
  assert.equal(brm.activityBooking(list, 'a-park'), null);
  assert.equal(brm.activityBooking(null, 'a-lunch'), null);
});

test('a venue alternative is always put back to the traveler, with its terms spelled out', () => {
  const card = brm.activityBooking(ex('booking-requests'), 'a-hagia').card;
  assert.equal(card.label, 'يحتاج قرارك');
  assert.equal(card.text, 'اقترح المكان: الساعة 10:30 · بـ3600 ليرة إجمالًا');
  assert.deepEqual(card.choices.map(c => c.id), ['accept', 'other', 'cancel']);
  assert.deepEqual(card.alternative, {date: '2026-12-20', minute: 630, windowStart: 630, windowEnd: 630, party: 2, maxPrice: {minor: 400000, currency: 'TRY'}, basedOnRequestId: 'br-0', avoid: {date: '2026-12-20', minute: 540}});
  // Accepting opens the form with the alternative — the traveler still reviews and approves.
  const form = brm.initialForm({list: ex('booking-requests'), activityId: 'a-hagia', item: null, day: day2, from: card.alternative});
  assert.deepEqual([form.minute, form.flex, form.price, form.basedOnRequestId], [630, 0, '4000', 'br-0']);
});

test('payment or personal data requests are never handled for the traveler', () => {
  const r = {...ex('booking-requests').items[0]};
  r.reply = {...r.reply, outcome: 'confirmed', requiresPayment: true, extraDataRequested: true};
  const card = brm.requestCard(r);
  assert.deepEqual(card.choices.map(c => [c.id, c.label]), [['cancel', 'أغلق الطلب هنا']]);
  assert.match(card.text, /ردّ عليه مباشرة من بريدك؛ قد يكون حجز لك موعدًا/);
  assert.equal(card.notes[2], 'الإغلاق هنا لا يلغي شيئًا لدى المكان.');
  assert.match(card.notes[0], /خارج التطبيق/);
  assert.match(card.notes[1], /لا نشاركها عنك/);
  const failed = brm.requestCard({...r, reply: null, reason: 'delivery_failed'});
  assert.match(failed.text, /لن نعيد المحاولة دون اعتمادك/);
  const unknown = brm.requestCard({...r, status: 'delivery_unknown'});
  assert.deepEqual(unknown.choices.map(c => c.id), ['cancel']);
  assert.match(unknown.text, /لن نعيد الإرسال تلقائيًا/);
});

test('terms: whole-unit price (Arabic digits too) to minor units; window from flexibility', () => {
  assert.equal(brm.toMinor('٣٠٠٠', 'TRY'), 300000);
  assert.equal(brm.toMinor('1,500', 'JPY'), 1500);
  assert.equal(brm.toMinor('0', 'TRY'), null);
  const form = {...brm.initialForm({list: ex('booking-requests'), activityId: 'a-lunch', item: lunch, day: day2}), price: '3000'};
  const {body} = brm.buildCreate(form, 2);
  assert.deepEqual(body, {activityId: 'a-lunch', tripRevision: 2, date: '2026-12-20', minute: 720, windowStart: 690, windowEnd: 750, party: 2, maxPrice: {minor: 300000, currency: 'TRY'}, basedOnRequestId: null});
  assertSchema('BookingRequestCreate', body);
  const approval = brm.approvalView(ex('booking-request-draft'));
  assert.equal(approval.lines[1].value, 'الأحد 20 ديسمبر · 12:00 · مرونة 11:30–12:30');
  assert.equal(approval.lines[3].value, '3000 ليرة');
  assert.ok(approval.promises.some(p => /لا ندفع عنك/.test(p)));
});

test('preview: draft → explicit approval → awaiting; alternative replaces the old request; stale is 409', () => {
  let rev = 2;
  const p = createBookingPreview(ex('booking-requests'), () => rev);
  const body = {activityId: 'a-lunch', tripRevision: 2, date: '2026-12-20', minute: 720, windowStart: 690, windowEnd: 750, party: 2, maxPrice: {minor: 300000, currency: 'TRY'}, basedOnRequestId: null};
  const draft = p.post('/trips/trip-ist/booking-requests', body);
  assertSchema('BookingRequestView', draft);
  assert.equal(draft.status, 'draft');
  assert.throws(() => p.post('/trips/trip-ist/booking-requests', body), e => e.status === 409);
  assert.throws(() => p.post(`/trips/trip-ist/booking-requests/${draft.id}/approve`, {expectedRevision: 1}), e => e.status === 409);
  const sent = p.post(`/trips/trip-ist/booking-requests/${draft.id}/approve`, {expectedRevision: 1, confirm: true});
  assert.equal(sent.status, 'awaiting_reply');
  assert.throws(() => p.post(`/trips/trip-ist/booking-requests/${draft.id}/cancel`, {expectedRevision: sent.revision}), e => e.status === 409);
  const list = p.get('/trips/trip-ist/booking-requests');
  assertSchema('BookingRequestList', list);
  assert.equal(list.note, 'معاينة: لم يُرسل بريد فعلي.');
  const alt = brm.activityBooking(list, 'a-hagia').card.alternative;
  p.post('/trips/trip-ist/booking-requests', {activityId: 'a-hagia', tripRevision: 2, ...alt});
  const after = p.get('/trips/trip-ist/booking-requests');
  assert.equal(after.items.find(r => r.id === 'br-0').status, 'cancelled');
  assert.equal(brm.activityBooking(after, 'a-hagia').card.status, 'draft');
  rev = 3;
  assert.throws(() => p.post('/trips/trip-ist/booking-requests', {...body, activityId: 'a-hagia'}), e => e.status === 409);
});

test('Trips: requests waiting on the traveler are listed with a way to open them', () => {
  const items = brm.attentionItems(ex('booking-requests'), model);
  assert.deepEqual(items.map(i => [i.title, i.detail, i.target.activityId]), [['طلب حجز · آيا صوفيا', 'يحتاج قرارك', 'a-hagia']]);
  assert.deepEqual(brm.attentionItems({items: [ex('booking-request-approved')]}, model), []);
  assert.match(brm.bookingError({status: 409}), /تغيّر/);
  assert.match(brm.bookingError(new Error('x')), /لم يُرسل شيء/);
});

test('kept emails (owner decision #196): read in their own direction; the text decides nothing', () => {
  assertSchema('BookingRequestMessages', ex('booking-request-messages'));
  const card = brm.activityBooking(ex('booking-requests'), 'a-hagia').card;
  assert.equal(card.read, 'اقرأ رد المكان');
  assert.equal(card.text.includes('بريدك'), false);
  assert.equal(brm.requestCard(ex('booking-request-draft')).read, null);
  const v = brm.messagesView(ex('booking-request-messages'), ex('booking-requests').items[0]);
  assert.deepEqual(v.items.map(m => [m.title, m.when, m.rtl]), [['أرسلنا باسم رِحلة', '5 ديسمبر', false], ['رد المكان', '6 ديسمبر', false]]);
  assert.match(v.note, /لن نتصرف بناءً على ما يطلبه النص/);
  assert.equal(brm.messagesView({items: [{...ex('booking-request-messages').items[1], language: 'ar'}]}).items[0].rtl, true);
  assert.equal(brm.messagesView({items: []}).empty, 'لا رسائل محفوظة لهذا الطلب بعد.');
  const p = createBookingPreview(ex('booking-requests'), () => 2, ex('booking-request-messages'));
  assert.equal(p.get('/trips/trip-ist/booking-requests/br-0/messages').items.length, 2);
  assert.throws(() => p.get('/trips/trip-ist/booking-requests/nope/messages'), e => e.status === 404);
  assert.match(read('mobile/ui/AppShell.js'), /messages:id=>source\.get\(`\$\{base\}\/\$\{enc\(id\)\}\/messages`\)/);
});

test('editing terms from the approval screen closes the unsent draft first (one live draft)', () => {
  const p = createBookingPreview(ex('booking-requests'), () => 2);
  const body = {activityId: 'a-lunch', tripRevision: 2, date: '2026-12-20', minute: 720, windowStart: 690, windowEnd: 750, party: 2, maxPrice: {minor: 300000, currency: 'TRY'}, basedOnRequestId: null};
  const draft = p.post('/trips/trip-ist/booking-requests', body);
  assert.throws(() => p.post('/trips/trip-ist/booking-requests', {...body, minute: 780}), e => e.status === 409);
  p.post(`/trips/trip-ist/booking-requests/${draft.id}/cancel`, {expectedRevision: draft.revision});
  assert.equal(p.post('/trips/trip-ist/booking-requests', {...body, minute: 780}).status, 'draft');
  const ui = read('mobile/ui/BookingRequest.js');
  assert.match(ui, /onBack=\{\(\)=>editDraft\(mode\)\}/);
  assert.match(ui, /api\.cancel\(m\.request\.id,m\.request\.revision\)/);
});

test('replacement follows the server rules (#261): only after non-send, decline or alternative; new slot unless non-send', () => {
  const [hagia] = ex('booking-requests').items;
  const alt = brm.replacementFrom(hagia);
  assert.deepEqual([alt.basedOnRequestId, alt.avoid], ['br-0', {date: '2026-12-20', minute: 540}]);
  const form = {...brm.initialForm({list: ex('booking-requests'), activityId: 'a-hagia', item: null, day: day2, from: alt}), price: '4000'};
  assert.equal(brm.buildCreate(form, 2).error, 'اختر وقتًا مختلفًا عن طلبك السابق.');
  assert.equal(brm.buildCreate({...form, minute: 600}, 2).body.basedOnRequestId, 'br-0');
  const failed = {...hagia, reason: 'delivery_failed', reply: null};
  assert.equal(brm.replacementFrom(failed).avoid, null, 'a definite non-send may retry the same slot');
  assert.deepEqual(brm.requestCard(failed).choices.map(c => c.label), ['راجِع وأعد الإرسال', 'أغلق الطلب هنا']);
  assert.deepEqual(brm.requestCard({...hagia, status: 'delivery_unknown'}).choices.map(c => c.label), ['أغلق الطلب هنا']);
  assert.deepEqual(brm.requestCard(ex('booking-request-draft')).choices.map(c => c.label), ['اعتمد وأرسل', 'ألغِ الطلب']);

  const body = {activityId: 'a-hagia', tripRevision: 2, date: '2026-12-20', minute: 540, windowStart: 540, windowEnd: 540, party: 2, maxPrice: {minor: 400000, currency: 'TRY'}, basedOnRequestId: 'br-0'};
  const p = createBookingPreview(ex('booking-requests'), () => 2);
  assert.throws(() => p.post('/trips/trip-ist/booking-requests', body), e => e.status === 409, 'same slot after an alternative');
  assert.equal(p.post('/trips/trip-ist/booking-requests', {...body, minute: 600}).status, 'draft');
  const q = JSON.parse(JSON.stringify(ex('booking-requests')));
  q.items[0].reply.outcome = 'question';
  const pq = createBookingPreview(q, () => 2);
  assert.throws(() => pq.post('/trips/trip-ist/booking-requests', {...body, minute: 600}), e => e.status === 409, 'a question cannot be replaced');
  pq.post('/trips/trip-ist/booking-requests/br-0/cancel', {expectedRevision: 4});
  assert.throws(() => pq.post('/trips/trip-ist/booking-requests', {...body, minute: 600, basedOnRequestId: null}), e => e.status === 409, 'closing here does not free the activity');
});

test('#263: «أرسلنا» only after the mail provider accepted; a kept copy is not proof of sending', () => {
  const msgs = {items: [ex('booking-request-messages').items[0]]};
  const r = ex('booking-requests').items[0];
  const title = req => brm.messagesView(msgs, req).items[0].title;
  assert.equal(title({...r, status: 'awaiting_reply', reply: null}), 'أرسلنا باسم رِحلة');
  for (const status of ['confirmed', 'declined']) assert.equal(title({...r, status}), 'أرسلنا باسم رِحلة');
  assert.equal(title({...r, status: 'delivery_unknown', reply: null}), 'نص رسالتنا · لا نعرف إن أُرسلت');
  assert.equal(title({...r, status: 'needs_action', reason: 'delivery_failed', reply: null}), 'نص رسالتنا · لم تُرسل');
  for (const status of ['approved', 'dispatching']) assert.equal(title({...r, status, reply: null}), 'نص رسالتنا · يُرسل الآن');
  assert.equal(title(null), 'نص رسالتنا', 'request unknown: never claims sending');
  assert.equal(title({...r, status: 'cancelled', reply: null}), 'نص رسالتنا');
  assert.equal(brm.requestCard({...r, status: 'delivery_unknown', reply: null}).read, 'اقرأ نص رسالتنا');
  assert.equal(brm.requestCard({...r, status: 'awaiting_reply', reply: null}).read, 'اقرأ الرسالة المرسلة');
  assert.match(read('mobile/ui/BookingRequest.js'), /brm\.messagesView\(m,request\)/);
});
