// #21 UX review: one card per activity in the model's program, built only from ReferenceVisitProposed.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require = createRequire(import.meta.url);
const rv = require('../mobile/ui/reference-plan-view.cjs');
const {plan} = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-plan.json', import.meta.url), 'utf8'));
const fact = (basis, verification, sourceIds = []) => ({basis, verification, sourceIds, checkedAt: verification === 'supported' ? '2026-12-11T01:00:00Z' : null});
const ok = fact('source_reported', 'supported', ['s1']);
const unchecked = fact('model_estimate', 'unchecked');
const visit = over => ({id: 'x', title: 'متحف', kind: 'place', start: 600, durationMinutes: 90, readiness: 'conditional', note: null,
  place: {name: 'متحف المدينة', address: 'شارع ١', identity: ok, location: ok}, hours: ok, dateEvidence: ok, duration: unchecked,
  openingStart: 540, openingEnd: 1020, price: null, priceEvidence: fact('unknown', 'unchecked'),
  availability: 'unknown', availabilityEvidence: fact('unknown', 'unchecked'), summary: null, ...over});
const card = v => {
  const p = structuredClone(plan);
  p.days[0].visits = [v];
  p.days[0].legs = [];
  return rv.planView(p).days[0].items.find(i => i.type === 'visit');
};

test('cards: the example plan gives every visit a card with its length', () => {
  const cards = rv.planView(plan).days.flatMap(d => d.items).filter(i => i.type === 'visit');
  assert.ok(cards.length > 0);
  for (const c of cards) assert.equal(typeof c.length, 'string');
});

test('cards: length, opening hours and the maps link of a place', () => {
  const c = card(visit());
  assert.equal(c.length, require('../mobile/ui/format.cjs').minutes(90));
  assert.equal(c.opening, 'يفتح 09:00–17:00');
  assert.ok(c.map.startsWith('https://www.google.com/maps/search/?api=1&query='));
  assert.equal(decodeURIComponent(c.map.split('query=')[1]), 'متحف المدينة، شارع ١');
});

test('cards: opening hours are left out when sources disagree, and the status says so', () => {
  const c = card(visit({hours: fact('source_reported', 'conflicting', ['s1'])}));
  assert.equal(c.opening, null);
  assert.equal(c.status.tone, 'warn');
});

test('cards: availability only from a read source', () => {
  assert.equal(card(visit({availability: 'not_required', availabilityEvidence: ok})).availability, 'لا يحتاج حجزًا');
  assert.equal(card(visit({availability: 'reported_unavailable', availabilityEvidence: ok})).availability, 'غير متاح حسب المصدر');
  assert.equal(card(visit({availability: 'reported_available', availabilityEvidence: unchecked})).availability, null);
});

test('cards: the description shows unless a source contradicts it', () => {
  assert.equal(card(visit({summary: {text: ' متحف للفن الحديث ', fact: unchecked}})).about, 'متحف للفن الحديث');
  assert.equal(card(visit({summary: {text: 'وصف', fact: fact('source_reported', 'conflicting', ['s1'])}})).about, null);
  assert.equal(card(visit({summary: null})).about, null);
});

test('cards: no maps link for the traveler\'s own fixed appointment or a nameless place', () => {
  assert.equal(card(visit({kind: 'protected'})).map, null);
  assert.equal(card(visit({place: {name: ' ', address: null, identity: ok, location: ok}})).map, null);
});

test('cards: the screen lays each visit out as a card, legs between them', () => {
  const src = readFileSync(new URL('../mobile/ui/ReferencePlan.js', import.meta.url), 'utf8');
  assert.match(src, /style=\{s\.card\}/);
  assert.match(src, /افتح في الخرائط/);
  assert.match(src, /s\.legLine/);
  assert.doesNotMatch(src, /endPlace|d\.end\b.*map/, 'the lodging is never sent to a maps search');
});
