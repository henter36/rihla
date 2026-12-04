import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import dm from '../mobile/ui/day-model.cjs';

const model = JSON.parse(readFileSync(new URL('../contracts/examples/current/trip-model.json', import.meta.url), 'utf8'));
const clone = x => JSON.parse(JSON.stringify(x));

test('picks today, else the next day, else the first; honours an explicit day', () => {
  assert.equal(dm.dayProgramView({model, today: '2026-12-20'}).dayId, 'd2');
  assert.equal(dm.dayProgramView({model, today: '2026-12-04'}).dayId, 'd1');
  assert.equal(dm.dayProgramView({model, today: '2027-01-30'}).dayId, 'd1');
  assert.equal(dm.dayProgramView({model, today: '2026-12-04', dayId: 'd3'}).dayId, 'd3');
});

test('day 2 timeline: visits and legs in order, Arabic text only', () => {
  const v = dm.dayProgramView({model, today: '2026-12-20'});
  assert.equal(v.title, 'اليوم 2');
  assert.equal(v.subtitle, 'الأحد 20 ديسمبر');
  assert.deepEqual(v.items.filter(i => i.type === 'visit').map(i => i.title), ['آيا صوفيا', 'صهريج البازيليك', 'غداء', 'حديقة غولهانة']);
  assert.equal(v.items[1].time, '09:00 – 10:30');
  assert.equal(v.items[1].length, 'ساعة و30 دقيقة');
  assert.match(v.summary, /^4 أنشطة/);
  assert.doesNotMatch(JSON.stringify(v), /\d{4}-\d{2}-\d{2}|route_review_required|manual_visit|walk"/);
});

test('only an imported confirmation shows as confirmed; manual visits get no booking badge', () => {
  const d3 = dm.dayProgramView({model, today: '2026-12-21'});
  const tour = d3.items.find(i => i.title === 'جولة بحرية في البوسفور');
  assert.equal(tour.booking.label, 'مؤكد');
  const bazaar = d3.items.find(i => i.title === 'البازار الكبير');
  assert.equal(bazaar.booking, null);
});

test('unverified transitions are labelled and never get invented minutes', () => {
  const v = dm.dayProgramView({model, today: '2026-12-20'});
  const legs = v.items.filter(i => i.type === 'leg');
  assert.ok(legs.length > 0);
  for (const l of legs) { assert.equal(l.minutes, null); assert.ok(l.status); }
  assert.match(v.warning, /بلا تحقق من المسار/);
});

test('bookingState and feasibility from contract C4 (#63) are used when present', () => {
  const m = clone(model);
  const d2 = m.days.find(d => d.id === 'd2');
  d2.feasibility = {score: 86, reasons: [{code: 'walk', text: 'مشي معتدل'}]};
  d2.items.find(i => i.title === 'صهريج البازيليك').bookingState = 'bookable';
  const v = dm.dayProgramView({model: m, today: '2026-12-20'});
  assert.equal(v.feasibility.score, 86);
  assert.equal(v.items.find(i => i.title === 'صهريج البازيليك').booking.label, 'احجز من الشريك');
  assert.equal(dm.dayProgramView({model, today: '2026-12-20'}).feasibility, null);
});

test('fixed items are flagged; durations in Arabic', () => {
  const d1 = dm.dayProgramView({model, today: '2026-12-19'});
  assert.ok(d1.items.find(i => i.title === 'الوصول والراحة').flags.includes('مثبّت'));
  assert.equal(dm.duration(120), 'ساعتان');
  assert.equal(dm.duration(45), '45 دقيقة');
});

test('empty model is handled', () => {
  assert.equal(dm.dayProgramView({model: {days: []}, today: '2026-12-20'}).empty, true);
});

test('a zero-width transition window reads as a departure time', () => {
  const v = dm.dayProgramView({model, today: '2026-12-20'});
  const first = v.items[0];
  assert.equal(first.type, 'leg');
  assert.equal(first.window, 'الانطلاق 09:00');
});
