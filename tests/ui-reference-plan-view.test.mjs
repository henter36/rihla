// The model-authored program (#529 T1) as the traveler reads it, on the proposed example.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require = createRequire(import.meta.url);
const rv = require('../mobile/ui/reference-plan-view.cjs');
const {plan} = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-plan.json', import.meta.url), 'utf8'));
const fact = (basis, verification, sourceIds = []) => ({basis, verification, sourceIds, checkedAt: verification === 'supported' ? '2026-12-11T01:00:00Z' : null});
const ok = fact('source_reported', 'supported', ['s1']);
const visit = over => ({id: 'x', title: 't', kind: 'place', start: 600, durationMinutes: 60, readiness: 'conditional', note: 'ignored',
  place: {name: 'p', address: null, identity: ok, location: ok}, hours: ok, dateEvidence: ok, duration: fact('model_estimate', 'unchecked'),
  price: null, priceEvidence: fact('unknown', 'unchecked'), availability: 'unknown', availabilityEvidence: fact('unknown', 'unchecked'), ...over});

test('the example keeps the model order: legs sit between the visits they join', () => {
  const v = rv.planView(plan);
  const d1 = v.days[0].items.map(i => `${i.type}:${i.id}`);
  assert.equal(d1.filter(x => x.startsWith('visit:')).join(','), 'visit:v1,visit:v2');
  assert.ok(d1.indexOf('visit:v1') < d1.indexOf('visit:v2'));
  assert.equal(v.days[0].items[0].type, 'leg');
  assert.equal(v.days[0].options.length, 1);
  assert.equal(v.days[0].options[0].line, 'يحتاج تأكيد موعد الفعالية');
  assert.ok(v.days.every(d => d.items.every(i => i.id !== 'o1')));
});

test('one line at most, from basis/verification only — never the model note', () => {
  const [v1, v2] = rv.planView(plan).days[0].items.filter(i => i.type === 'visit');
  assert.deepEqual(v1.status, {tone: 'muted', text: 'مدة تقديرية'});
  assert.equal(v2.fixed, true);
  assert.equal(v2.status, null);
  const v3 = rv.planView(plan).days[1].items.find(i => i.type === 'visit');
  assert.equal(v3.status.text, 'الموقع يحتاج تأكيدًا');
  assert.equal(rv.statusLine(visit({note: 'مؤكد ومتحقق'})).text, 'مدة تقديرية');
});

test('order of what to say: event date, place, location, hours, then duration', () => {
  assert.equal(rv.statusLine(visit({kind: 'event', dateEvidence: fact('unknown', 'unchecked')})).text, 'يحتاج تأكيد موعد الفعالية');
  assert.equal(rv.statusLine(visit({dateEvidence: fact('unknown', 'unchecked')})).text, 'مدة تقديرية');
  assert.equal(rv.statusLine(visit({hours: fact('source_reported', 'conflicting', ['s1'])})).text, 'ساعات العمل غير مؤكدة، تحقّق قبل الذهاب');
  assert.equal(rv.statusLine(visit({hours: fact('model_estimate', 'unchecked')})).text, 'ساعات العمل تحتاج تحققًا');
  assert.equal(rv.statusLine(visit({hours: fact('traveler', 'unchecked')})).text, 'مدة تقديرية');
  assert.equal(rv.statusLine(visit({duration: ok})), null);
});

test('a source link only from a supported fact whose source was read', () => {
  const v1 = rv.planView(plan).days[0].items.find(i => i.id === 'v1');
  assert.deepEqual(v1.source, {url: 'https://fixture.example.org/museum', label: 'مصدر اصطناعي لمتحف'});
  const unread = [{id: 's1', url: 'https://a.example', title: null, retrievedAt: null}];
  assert.equal(rv.sourceLink(visit({}), unread), null);
  assert.equal(rv.sourceLink(visit({hours: fact('source_reported', 'unchecked', ['s1']), place: {name: 'p', identity: fact('unknown', 'unchecked'), location: fact('unknown', 'unchecked')}, dateEvidence: fact('unknown', 'unchecked')}),
    [{id: 's1', url: 'https://a.example', title: null, retrievedAt: '2026-12-11T01:00:00Z'}]), null);
});

test('estimated legs say so; a price needs a supported read', () => {
  const legs = rv.planView(plan).days[1].items.filter(i => i.type === 'leg');
  assert.ok(legs.every(l => l.estimated && l.note === 'مدة تنقل تقديرية'));
  assert.equal(rv.legView({id: 'l', fromId: 'a', toId: 'b', mode: 'walk', durationMinutes: 0, duration: fact('model_estimate', 'unchecked')}).note, null);
  assert.equal(rv.priceText(visit({price: {amount: 12, currency: 'EUR', fetchedAt: '2026-12-11T01:00:00Z'}})), null);
  assert.equal(rv.priceText(visit({price: {amount: 12, currency: 'EUR', fetchedAt: '2026-12-11T01:00:00Z'}, priceEvidence: ok})), '12 EUR');
});

test('a conditional plan is still saveable; issues split by who acts', () => {
  const v = rv.planView(plan);
  assert.doesNotMatch(v.summary, /التعديل/);
  assert.match(v.summary, /قابلة للحفظ/);
  assert.equal(v.issues.forTraveler.length, 0);
  assert.equal(v.issues.inline[0].code, 'LOCATION_NEEDS_CONFIRMATION');
  assert.equal(rv.planView({strategy: 'other'}), null);
});

test('nothing checked yet: one plan-level sentence, not the same line under every visit (#543)', () => {
  const unchecked = fact('source_reported', 'unchecked');
  const v = over => visit({hours: unchecked, dateEvidence: unchecked, place: {name: 'p', identity: unchecked, location: unchecked}, ...over});
  const raw = {strategy: 'reference_model', readiness: 'conditional', sources: [], issues: [], days: [{id: 'd1', date: '2026-12-22', city: 'c', start: 540, end: 1260, startPlace: {name: 'h'}, endPlace: {name: 'h'}, legs: [], preliminaryOptions: [], freeTimeNote: null,
    visits: [v({id: 'a'}), v({id: 'b', kind: 'event'}), v({id: 'c', hours: fact('source_reported', 'conflicting', ['s1'])})]}]};
  const view = rv.planView(raw);
  const [a, b, c] = view.days[0].items.filter(i => i.type === 'visit');
  assert.doesNotMatch(view.summary, /التعديل/);
  assert.match(view.summary, /لم يُتحقق من تفاصيل هذا البرنامج بعد/);
  assert.equal(a.status, null);
  assert.equal(b.status.text, 'يحتاج تأكيد موعد الفعالية');
  assert.deepEqual(c.status, {tone: 'warn', text: 'ساعات العمل غير مؤكدة، تحقّق قبل الذهاب'});
  raw.days[0].visits[0] = v({id: 'a', hours: ok});
  assert.equal(rv.planView(raw).days[0].items.find(i => i.id === 'a').status.text, 'الموقع يحتاج تأكيدًا');
});

test('reference plans disclose read-only access without promising an edit after save', () => {
  assert.match(rv.SAVE.access, /تعديل الأنشطة غير متاح/);
  const {referenceActivityView} = require('../mobile/ui/reference-day-view.cjs');
  const day = plan.days[0];
  const activity = referenceActivityView({plan, dayId:day.id, visitId:day.visits[0].id});
  assert.ok(activity.flags.includes('للعرض فقط'));
  assert.deepEqual(activity.actions, []);
});

test('activity details keep draft readiness and identify only adjacent unverified legs', () => {
  const {referenceActivityView} = require('../mobile/ui/reference-day-view.cjs');
  const day = plan.days[0];
  const id = day.visits[0].id;
  const incoming = {fromId: day.id + ':start', toId: id, status:'unverified'};
  const outgoing = {fromId: id, toId: day.visits[1].id, status:'unverified'};
  function warning(legs, readiness='draft') {
    const sample = {...plan, readiness, days:[{...day, legs}]};
    return referenceActivityView({plan:sample,dayId:day.id,visitId:id}).draftWarning;
  }
  assert.equal(warning(day.legs,'conditional'),null);
  assert.equal(warning([{...incoming,toId:'other'}]),'مسودة، غير جاهزة للتنفيذ.');
  assert.equal(warning([{...incoming,status:'estimated'}]),'مسودة، غير جاهزة للتنفيذ.');
  assert.match(warning([incoming]), /إلى هذا النشاط/);
  assert.doesNotMatch(warning([incoming]), /بعد هذا النشاط/);
  assert.match(warning([outgoing]), /بعد هذا النشاط/);
  assert.match(warning([incoming,outgoing]), /إلى هذا النشاط.*بعد هذا النشاط/);
});
