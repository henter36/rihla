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
  assert.equal(v.unlink, null);
  assert.deepEqual(v.issues, ['يطابق أكثر من رحلة', 'يتعارض مع برنامج الرحلة']);
  const un = mm.associationView({...auto, association: {...auto.association, state: 'unlinked_by_traveler', candidates: []}}, name);
  assert.equal(un.confirm, null);
  assert.equal(mm.receivedView({items: [{...auto, association: {...auto.association, state: 'unlinked_by_traveler', candidates: []}}]}, 5, name).items[0].reviewable, false, 'no review button after unlinking');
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
