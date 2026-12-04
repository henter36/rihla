import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import am from '../mobile/ui/activity-model.cjs';

const read = p => JSON.parse(readFileSync(new URL(`../contracts/examples/${p}`, import.meta.url), 'utf8'));
const model = read('current/trip-model.json');
const offers = read('proposed/activity-offers.json');
const itemOf = (dayId, title) => model.days.find(d => d.id === dayId).items.find(i => i.title === title);

test('manual visit with partner offers: no price without fetchedAt, affiliate disclosed, availability in Arabic', () => {
  const v = am.activityView({model, dayId: 'd2', itemId: itemOf('d2', 'صهريج البازيليك').id, offers});
  assert.equal(v.booking.state, 'offers');
  assert.equal(v.booking.offers.length, 2);
  for (const o of v.booking.offers) { assert.equal(o.price, 'السعر لدى الشريك'); assert.equal(o.affiliate, true); assert.equal(o.availability, 'التوفر غير متحقق'); }
  assert.match(v.booking.note, /لا حسب العمولة/);
  assert.equal(v.facts[0].value, 'اليوم 2 · الأحد 20 ديسمبر');
  assert.deepEqual(v.actions.map(a => a.id), ['move', 'alternatives', 'pin', 'remove']);
});

test('a price is shown only with its fetch time; unavailable offers cannot be opened', () => {
  const o = am.offerView({partnerId: 'p', partnerName: 'ش', deepLink: 'https://example.com', isAffiliate: true, availability: 'unavailable', availabilityCheckedAt: '2026-12-04T10:00:00Z', price: {amount: 120, currency: 'SAR', fetchedAt: '2026-12-04T10:00:00Z'}, cancellation: 'إلغاء مجاني', cancellationCheckedAt: null});
  assert.equal(o.price, '120 ر.س · حتى 4 ديسمبر');
  assert.equal(o.available, false);
  assert.equal(o.cancellation, null, 'cancellation terms need a check time');
  assert.equal(am.offerView({...offers.offers[0], price: {amount: 120, currency: 'SAR'}}).price, 'السعر لدى الشريك');
});

test('imported confirmation: confirmed state, provider and reference, no move/remove', () => {
  const v = am.activityView({model, dayId: 'd3', itemId: itemOf('d3', 'جولة بحرية في البوسفور').id, offers: null});
  assert.equal(v.booking.state, 'confirmed');
  assert.match(v.booking.detail, /example-tickets/);
  assert.match(v.booking.detail, /EX-1001/);
  assert.deepEqual(v.actions, []);
});

test('no offers and no sources: honest empty states', () => {
  const v = am.activityView({model, dayId: 'd3', itemId: itemOf('d3', 'البازار الكبير').id, offers: null});
  assert.equal(v.booking.state, 'none');
  assert.match(v.sourcesNote, /أُضيف يدويًا/);
  assert.doesNotMatch(JSON.stringify(v), /\d{4}-\d{2}-\d{2}|manual_visit|unknown"/);
});

test('unknown item returns null', () => {
  assert.equal(am.activityView({model, dayId: 'd2', itemId: 'nope'}), null);
});
