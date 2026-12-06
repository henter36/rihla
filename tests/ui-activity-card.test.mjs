import test from 'node:test';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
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
  assert.deepEqual(v.actions.map(a => a.id), ['move', 'remove']);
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
  assert.equal(v.sourcesNote, 'لا يوجد مصدر مرتبط بهذا العنصر.', 'no claim about how it was added');
  assert.equal(v.summary, null);
  assert.equal(v.summaryNote, 'لا نبذة متحقق منها بعد عن هذا النشاط.');
  assert.equal(v.maps.label, 'ابحث عنه في الخرائط', 'a name search is never shown as a confirmed location');
  assert.match(v.maps.note, /تأكد أنه المكان الصحيح/);
  assert.doesNotMatch(JSON.stringify(v), /\d{4}-\d{2}-\d{2}|manual_visit|unknown"/);
});

test('unknown item returns null', () => {
  assert.equal(am.activityView({model, dayId: 'd2', itemId: 'nope'}), null);
});

test('card: confirmed place opens maps by ID; summary, address and user-added note when present', () => {
  const m = JSON.parse(JSON.stringify(model));
  const it = m.days[2].items.find(i => i.title === 'البازار الكبير');
  Object.assign(it, {placeId: 'ChIJ-example', address: 'بيازيد، إسطنبول', summary: {text: 'سوق مسقوف من القرن الخامس عشر.', sourceId: null}, provenance: 'user_added'});
  const v = am.activityView({model: m, dayId: 'd3', itemId: it.id, offers: null});
  assert.equal(v.maps.label, 'افتح في الخرائط');
  assert.match(v.maps.url, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=.+&query_place_id=ChIJ-example$/);
  assert.equal(v.maps.note, null);
  assert.deepEqual([v.address, v.summary, v.summaryNote], ['بيازيد، إسطنبول', 'سوق مسقوف من القرن الخامس عشر.', null]);
  assert.equal(v.sourcesNote, 'أضفته بنفسك؛ لا يوجد مصدر مرتبط.');
});

test('summary is attributed as a source excerpt in the publisher language (#165)', () => {
  const m = JSON.parse(JSON.stringify(model));
  const it = m.days[2].items.find(i => i.title === 'البازار الكبير');
  const id = 'source:' + 'a'.repeat(64);
  Object.assign(it, {summary: {text: 'Mercat cobert del segle XV.', sourceId: id}});
  m.sources = [...(m.sources ?? []), {id, activityId: it.activityId, url: 'https://www.example.org/agenda', retrievedAt: '2026-12-01T09:00:00.000Z', status: 'source_observation_unconfirmed'}];
  const v = am.activityView({model: m, dayId: 'd3', itemId: it.id, offers: null});
  assert.match(v.summarySource, /^مقتطف من example\.org · .+، بلغة المصدر\.$/);
  Object.assign(it, {summary: {text: 'x', sourceId: 'missing'}});
  assert.equal(am.activityView({model: m, dayId: 'd3', itemId: it.id, offers: null}).summarySource, 'مقتطف من مصدر الفعالية، بلغة المصدر.');
  Object.assign(it, {summary: {text: 'x', sourceId: null}});
  assert.equal(am.activityView({model: m, dayId: 'd3', itemId: it.id, offers: null}).summarySource, null);
  delete it.summary;
  assert.equal(am.activityView({model: m, dayId: 'd3', itemId: it.id, offers: null}).summarySource, null);
});

test('day: a leg between two stops with the same name is a quiet note, not a warning', () => {
  const dm = require('../mobile/ui/day-model.cjs');
  const v = dm.dayProgramView({model, dayId: 'd1', today: '2026-12-04'});
  assert.ok(!v.items.some(i => i.type === 'leg' && i.from === i.to), 'no «الفندق ← الفندق» leg');
  assert.ok(v.items.some(i => i.type === 'note' && i.text === 'لا انتقال: في «الفندق» نفسه'));
  assert.ok(!JSON.stringify(v).includes('المكان نفسه؟ يحتاج تأكيدًا'));
});
