// #572: a time range inside a model title is dropped (the card shows the scheduled time once).
// #573: the day header reads «الثلاثاء 22 ديسمبر», not the raw ISO date.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require = createRequire(import.meta.url);
const rv = require('../mobile/ui/reference-plan-view.cjs');
const {plan} = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-plan.json', import.meta.url), 'utf8'));

test('#572: a range at the start or the end of a title is dropped', () => {
  assert.equal(rv.cleanTitle('09:30–12:00 | جولة صباحية في حدائق إل ريتيرو'), 'جولة صباحية في حدائق إل ريتيرو');
  assert.equal(rv.cleanTitle('جولة صباحية · 9:30-12:00'), 'جولة صباحية');
  assert.equal(rv.cleanTitle('10:00 — 11:30: متحف برادو'), 'متحف برادو');
  assert.equal(rv.cleanTitle('متحف برادو'), 'متحف برادو');
});

test('#572: a time inside a title is kept, and a title that is only a range stays as it is', () => {
  assert.equal(rv.cleanTitle('عرض الساعة 21:00 في المسرح'), 'عرض الساعة 21:00 في المسرح');
  assert.equal(rv.cleanTitle('09:30–12:00'), '09:30–12:00');
  assert.equal(rv.cleanTitle(null), '');
});

test('#572: the card title comes from the cleaned title, the time from the schedule', () => {
  const p = structuredClone(plan);
  const v = p.days[0].visits[0];
  v.title = `${'09:30–12:00'} | ${v.title}`;
  const card = rv.planView(p).days[0].items.find(i => i.type === 'visit' && i.id === v.id);
  assert.equal(card.title, plan.days[0].visits[0].title);
  assert.ok(!card.title.includes(':'));
});

test('#573: the day header is an Arabic date; the ISO date stays for keys', () => {
  const d = rv.planView(plan).days[0];
  assert.equal(d.date, plan.days[0].date);
  assert.match(d.label, /^(الأحد|الاثنين|الإثنين|الثلاثاء|الأربعاء|الخميس|الجمعة|السبت) \d{1,2} \S+$/);
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(d.label));
  const src = readFileSync(new URL('../mobile/ui/ReferencePlan.js', import.meta.url), 'utf8');
  assert.match(src, /\{d\.label\} · \{d\.city\}/);
});
