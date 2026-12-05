import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import plm from '../mobile/ui/placement-model.cjs';

const read = p => JSON.parse(readFileSync(new URL(`../contracts/examples/${p}`, import.meta.url), 'utf8'));
const model = read('current/trip-model.json');
const result = read('proposed/placement-options.json');
const candidate = {title: 'متحف الألعاب', place: 'متحف الألعاب', duration: 60};

test('options ranked, best first, with Arabic day and time', () => {
  const v = plm.placementView({result, model, candidate});
  assert.equal(v.options[0].badge, 'الأفضل');
  assert.equal(v.options[0].when, 'اليوم 3 · الاثنين 21 ديسمبر · 16:00 – 17:00');
  assert.deepEqual(v.options[0].impact.map(l => l.text), ['المشي +0.8 كم']);
  assert.equal(v.subtitle, 'ساعة');
  assert.equal(v.infeasible, null);
});

test('impact lines describe moves, removals, walking and feasibility', () => {
  const lines = plm.impactLines({moved: [{activityId: 'a', title: 'غداء', fromStart: 720, toStart: 750}], removed: [{activityId: 'b', title: 'حديقة'}], walkDeltaKm: -0.5, feasibilityDelta: -6}).map(l => l.text);
  assert.match(lines[0], /^غداء يتأخر 30 دقيقة/);
  assert.equal(lines[1], 'يُستبعد حديقة');
  assert.equal(lines[2], 'المشي −0.5 كم');
  assert.equal(lines[3], 'قابلية التنفيذ −6');
  assert.deepEqual(plm.impactLines({moved: [], removed: [], walkDeltaKm: null, feasibilityDelta: null}).map(l => l.text), ['لا يغيّر بقية اليوم']);
});

test('no options: the server reason is shown, never an invented slot', () => {
  const v = plm.placementView({result: {options: [], infeasible: {code: 'closed', text: 'المتحف مغلق في كل الأيام المتبقية'}}, model, candidate});
  assert.equal(v.options.length, 0);
  assert.equal(v.infeasible, 'المتحف مغلق في كل الأيام المتبقية');
});

test('at most three options are shown', () => {
  const many = {options: [1, 2, 3, 4].map(r => ({...result.options[0], optionId: 'o' + r, rank: r})), infeasible: null};
  assert.equal(plm.placementView({result: many, model, candidate}).options.length, 3);
});
