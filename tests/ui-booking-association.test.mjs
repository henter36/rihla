import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import mm from '../mobile/ui/mail-model.cjs';
import pa from '../mobile/ui/preview-association.cjs';
import {assertSchema} from './contract-response-check.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const inbox = JSON.parse(read('contracts/examples/proposed/booking-inbox.json'));
const name = id => ({'trip-ist': 'إسطنبول', 'trip-geo': 'جورجيا'})[id] ?? 'رحلتك';
const auto = structuredClone(pa.AUTO_ITEM);

test('an automatically linked booking says so and needs confirmation; it can be confirmed or unlinked', () => {
  const v = mm.associationView(auto, name);
  assert.equal(v.status, 'رُبط تلقائيًا برحلة «إسطنبول» · يحتاج تأكيدًا');
  assert.equal(v.confirm, 'أكّد');
  assert.equal(v.unlink, 'افكّ الربط');
  const r = mm.receivedView(pa.seedAssociations(inbox), 5, name);
  const row = r.items.find(i => i.id === auto.id);
  assert.equal(row.cta, 'أكّد');
  assert.equal(row.reviewable, true);
  assert.equal(row.unlink, 'افكّ الربط');
});

test('several matching trips: listed, the traveler chooses; issues are shown; unlinked stays unlinked', () => {
  const amb = {...auto, association: {...auto.association, state: 'ambiguous_needs_review', candidates: [{tripId: 'trip-ist', baseRevision: 2, reason: 'lodging_overlap'}, {tripId: 'trip-geo', baseRevision: 1, reason: 'lodging_overlap'}], issues: ['multiple_trips', 'schedule_conflict']}};
  const v = mm.associationView(amb, name);
  assert.match(v.status, /يطابق رحلات «إسطنبول» و«جورجيا»؛ اختر رحلته/);
  assert.deepEqual(v.issues, ['يطابق أكثر من رحلة', 'يتعارض مع برنامج الرحلة']);
  assert.equal(v.unlink, 'لا تربطه', 'several candidates can also be unlinked');
  const un = mm.associationView({...auto, association: {...auto.association, state: 'unlinked_by_traveler', candidates: []}}, name);
  assert.equal(un.confirm, 'اربطه يدويًا', 'unlinking stops automatic linking only; manual linking stays possible');
  const row = mm.receivedView({items: [{...auto, association: {...auto.association, state: 'unlinked_by_traveler', candidates: []}}]}, 5, name).items[0];
  assert.equal(row.reviewable, true);
  assert.equal(row.cta, 'اربطه يدويًا');
  assert.equal(row.unlink, null);
  const none = mm.associationView({...auto, association: {state: 'unmatched', candidates: [], issues: ['bound_trip_unavailable'], reviewRequired: true, associationRevision: 3}}, name);
  assert.equal(none.status, 'لم نجد رحلة تطابقه تلقائيًا');
  assert.deepEqual(none.issues, ['الرحلة المرتبطة بعنوان البريد لم تعد متاحة'], 'the reason stays visible');
  assert.equal(mm.associationView({...auto, association: undefined}), null, 'older servers: unchanged');
});

test('confirming preselects the linked trip; unlink sends revision and review token and keeps the booking', () => {
  const r = {item: auto, reviewToken: 'b'.repeat(64), boundTripId: null, trips: [{id: 'trip-ist', destination: 'إسطنبول', startDate: '2026-12-19', endDate: '2026-12-21', revision: 2}, {id: 'x', destination: 'أخرى', startDate: '2026-12-19', endDate: '2026-12-22', revision: 1}]};
  assert.equal(mm.bookingReviewView(r).preselect, 'trip-ist');
  const body = mm.unlinkBody(r);
  assert.deepEqual(body, {associationRevision: 1, reviewToken: 'b'.repeat(64), confirm: true});
  assertSchema('BookingAssociationUnlink', body);
  const out = pa.unlink(pa.seedAssociations(inbox), `/me/booking-inbox/${auto.id}/association/unlink`, body, 'b'.repeat(64));
  assertSchema('BookingAssociationUnlinkReceipt', out.receipt);
  assert.equal(out.receipt.providerMutation, false);
  assert.ok(out.inbox.items.some(i => i.id === auto.id), 'still in the inbox');
  assert.throws(() => pa.unlink(out.inbox, `/me/booking-inbox/${auto.id}/association/unlink`, body, 'b'.repeat(64)), /تغيّر الارتباط/, 'a stale revision is refused');
  assertSchema('BookingAssociation', auto.association);
  assert.match(mm.UNLINKED, /لم يتغير شيء لدى المزوّد/);
});

test('unlinking reads the association token, also for a booking the review refuses', () => {
  const cancelled = {...auto, reportedState: 'reported_cancelled'};
  const box = {items: [cancelled]};
  const r = pa.read(box, `/me/booking-inbox/${auto.id}/association`, 'c'.repeat(64));
  assert.equal(r.reviewToken, 'c'.repeat(64));
  assert.deepEqual(Object.keys(r.item).sort((a, b) => a.localeCompare(b)), ['association', 'id', 'status'], 'only the projection, no booking details or evidence');
  assertSchema('BookingAssociationRead', r);
  assert.deepEqual(mm.unlinkBody(r), {associationRevision: 1, reviewToken: 'c'.repeat(64), confirm: true});
  assert.equal(mm.receivedView(box, 5, name).items[0].reviewable, false, 'not reviewable, yet unlinkable');
  assert.equal(mm.receivedView(box, 5, name).items[0].unlink, 'افكّ الربط');
  assert.throws(() => pa.read({items: [{...auto, association: {...auto.association, state: 'unlinked_by_traveler'}}]}, `/me/booking-inbox/${auto.id}/association`, 'c'.repeat(64)), /لا ارتباط/);
  assert.match(read('mobile/ui/use-mail.js'), /source\.get\(`\/me\/booking-inbox\/\$\{encodeURIComponent\(id\)\}\/association`\)/);
});

test('offline or while another action runs: no request is started', async () => {
  const rg = (await import('../mobile/ui/run-guard.cjs')).default;
  const run = rg.createRunner();
  let calls = 0, blocked = 0;
  const start = () => { calls++; return new Promise(r => setTimeout(r, 10)); };
  const opts = offline => ({offline, onBlocked: () => blocked++, onBusy: () => {}, onError: () => {}});
  assert.equal(run(opts(true), start, () => {}), false);
  assert.equal(calls, 0, 'offline: zero GET/POST');
  assert.equal(blocked, 1);
  assert.equal(run(opts(false), start, () => {}), true);
  assert.equal(run(opts(false), start, () => {}), false, 'a second tap while the first runs is ignored');
  await new Promise(r => setTimeout(r, 30));
  assert.equal(calls, 1);
  assert.equal(run(opts(false), start, () => {}), true, 'free again after it finished');
  const src = read('mobile/ui/use-mail.js');
  assert.ok(src.includes('run(()=>withBookingRefresh(start,()=>setReview(null),reload),then)'), 'booking recovery stays inside the runner');
  for (const a of ['onReview', 'onConfirmReview', 'onUnlink']) assert.match(src, new RegExp(`${a}:[A-Za-z]+=>runBooking\\(\\(\\)=>source\\.`), a + ' passes a function, not a started request');
  for (const a of ['onConnect', 'onDisconnect']) assert.match(src, new RegExp(`${a}:[A-Za-z]+=>run\\(\\(\\)=>source\\.`), a + ' passes a function, not a started request');
});
