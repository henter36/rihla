// Owner, 11 Dec: a saved trip the model planned opens in the app's own day screen (cards per
// activity, day tabs) and each card opens the activity page. Built only from the model's plan.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require = createRequire(import.meta.url);
const rdv = require('../mobile/ui/reference-day-view.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const {plan} = JSON.parse(read('contracts/examples/proposed/reference-plan.json'));
const fact = (basis, verification, sourceIds = []) => ({basis, verification, sourceIds, checkedAt: verification === 'supported' ? '2026-12-11T01:00:00Z' : null});

test('day view: tabs for every day, the first day chosen, the plan order kept', () => {
  const v = rdv.referenceDayView({plan, dayId: null, today: '2026-01-01'});
  assert.equal(v.chips.length, plan.days.length);
  assert.equal(v.dayId, plan.days[0].id);
  assert.equal(v.title, 'اليوم 1');
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(v.subtitle), 'an Arabic date, not ISO');
  const visits = v.items.filter(i => i.type === 'visit').map(i => i.id);
  assert.deepEqual(visits, plan.days[0].visits.map(x => x.id));
  const types = v.items.map(i => i.type);
  assert.equal(types[0], 'leg', 'the first leg leaves the start place');
  assert.equal(v.feasibility, null, 'no score the plan does not carry');
});

test('day view: a tab selects that day', () => {
  const second = plan.days[1].id;
  const v = rdv.referenceDayView({plan, dayId: second, today: '2026-01-01'});
  assert.equal(v.dayId, second);
  assert.equal(v.title, 'اليوم 2');
  assert.ok(v.chips.find(c => c.id === second).selected);
});

test('cards: the shape VisitCard and LegRow read, nothing guessed', () => {
  const v = rdv.referenceDayView({plan, dayId: null, today: '2026-01-01'});
  for (const i of v.items.filter(x => x.type === 'visit')) {
    assert.equal(typeof i.time, 'string');
    assert.equal(typeof i.title, 'string');
    assert.ok(Array.isArray(i.flags));
    assert.ok(i.booking === null || typeof i.booking.label === 'string');
  }
  for (const l of v.items.filter(x => x.type === 'leg')) {
    assert.equal(typeof l.mode, 'string');
    assert.ok(l.minutes === null || Number.isInteger(l.minutes));
  }
});

test('activity page: the shape ActivityScreen reads; no booking, no photo, no edit actions yet', () => {
  const day = plan.days[0], visit = day.visits[0];
  const a = rdv.referenceActivityView({plan, dayId: day.id, visitId: visit.id});
  assert.ok(a.title);
  assert.ok(a.facts.some(x => x.label === 'الوقت'));
  assert.ok(a.facts.some(x => x.label === 'ساعات العمل'));
  assert.equal(a.booking.state, 'none');
  assert.deepEqual(a.actions, []);
  assert.ok(Array.isArray(a.sources));
  assert.equal(rdv.referenceActivityView({plan, dayId: day.id, visitId: 'missing'}), null);
});

test('activity page: sources only when a fact rests on a read source', () => {
  const p = structuredClone(plan);
  const v = p.days[0].visits[0];
  for (const k of ['hours', 'dateEvidence', 'duration', 'priceEvidence', 'availabilityEvidence']) v[k] = fact('model_estimate', 'unchecked');
  v.place = {...v.place, identity: fact('model_estimate', 'unchecked'), location: fact('model_estimate', 'unchecked')};
  v.summary = null;
  const a = rdv.referenceActivityView({plan: p, dayId: p.days[0].id, visitId: v.id});
  assert.deepEqual(a.sources, []);
  assert.match(a.sourcesNote, /لم يُقرأ مصدر/);
});

test('activity page: a fixed appointment of the traveler is never sent to maps', () => {
  const p = structuredClone(plan);
  const v = p.days[0].visits[0];
  v.kind = 'protected';
  const a = rdv.referenceActivityView({plan: p, dayId: p.days[0].id, visitId: v.id});
  assert.equal(a.maps, null);
  assert.ok(a.flags.includes('موعدك الثابت'));
  assert.match(read('mobile/ui/screens/ActivityScreen.js'), /\{view\.maps&&<Button/);
});

test('shell: the saved model trip opens the day screen, and a card opens the activity page', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.match(shell, /function ReferenceTrip\(\{program,plan,onBack,onOpenUrl,source,onUpdated,onBegin\}\)\{/);
  assert.match(shell, /rdv\.referenceDayView\(\{plan,dayId,today,journey\}\)/);
  assert.match(shell, /<ActivityScreen view=\{details\} onRemove=\{editable\?.+?:undefined\} album=\{null\} request=\{null\}/);
  assert.ok(shell.includes('const editable=enabled&&removal.canEdit(program.model,selected)'));
  assert.match(shell, /<DayScreen view=\{view\} tripTitle=/);
});

test('times stay in order inside Arabic text; the day title is the day and its date only', () => {
  const v = rdv.referenceDayView({plan, dayId: null, today: '2026-01-01'});
  const visit = v.items.find(i => i.type === 'visit');
  assert.match(visit.time, /^⁦\d{2}:\d{2} – \d{2}:\d{2}⁩$/);
  assert.ok(!v.subtitle.includes(plan.days[0].city), 'no city in the title');
  const cities = new Set(plan.days.map(d => d.city)).size;
  assert.equal(v.summary.includes(plan.days[0].city), cities > 1, 'the city joins the summary only across cities');
  const a = rdv.referenceActivityView({plan, dayId: plan.days[0].id, visitId: plan.days[0].visits[0].id});
  for (const fct of a.facts.filter(x => /\d{2}:\d{2}/.test(x.value) && x.label !== 'في برنامجك')) assert.match(fct.value, /^⁦.*⁩$/);
});


test('saved day keeps preliminary options outside the itinerary and scopes transfer notices to their day', () => {
  const copy = structuredClone(plan);
  const [day, other] = copy.days;
  const [option] = day.preliminaryOptions;
  copy.issues.push({dayId: day.id, code: 'LEG_REVIEW_REQUIRED', activityId: null});
  const view = () => rdv.referenceDayView({plan: copy, dayId: day.id});
  const notes = value => value.items.filter(i => i.type === 'note').map(i => i.text).join(' ');
  const first = view();
  assert.ok(notes(first).includes(option.title));
  assert.ok(notes(first).includes(option.reason));
  assert.match(notes(first), /خيار مبدئي/);
  assert.match(notes(first), /الانتقالات تحتاج إلى مراجعة/);
  assert.doesNotMatch(notes(first), /00:00/);
  assert.deepEqual(first.items.filter(i => i.type === 'visit').map(i => i.id), day.visits.map(v => v.id));
  assert.deepEqual(first.items.slice(0, day.visits.length + day.legs.length).filter(i => i.type !== 'visit').map(i => i.id), day.legs.map(l => l.id));
  option.title = '13:30–15:45 | معرض الحرف';
  option.proposedStart = 810;
  assert.match(notes(view()), /معرض الحرف/);
  assert.equal(notes(view()).split('13:30').length, 2);
  assert.doesNotMatch(notes(view()), /15:45/);
  assert.doesNotMatch(notes(rdv.referenceDayView({plan: copy, dayId: other.id})), /معرض الحرف|الانتقالات تحتاج إلى مراجعة/);
});
