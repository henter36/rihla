// #485 / #556: proposed wire shapes for the model-planned journey, checked on their example.
// Proposed only: no current operation changes here.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema} from './contract-response-check.mjs';
const yaml = readFileSync(new URL('../contracts/openapi.yaml', import.meta.url), 'utf8');
const ex = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-journey-envelopes.json', import.meta.url), 'utf8'));
const schema = name => JSON.parse(new RegExp(`^ {4}${name}: (.*)$`, 'm').exec(yaml)[1]);
const NAMES = ['ReferenceDraftEnvelopeProposed', 'ReferenceSavedEnvelopeProposed', 'ReferenceTripModelProposed',
  'ReferencePartialPlanProposed', 'ReferenceBlockedEnvelopeProposed', 'ReferenceTripSummaryProposed'];

test('the envelopes are proposed components, and no current operation names them', () => {
  for (const n of NAMES) assert.equal(schema(n)['x-status'], 'proposed', n);
  const paths = yaml.slice(yaml.indexOf('\npaths:'), yaml.indexOf('\ncomponents:'));
  for (const n of NAMES) assert.doesNotMatch(paths, new RegExp(n), n);
});

test('every example conforms to its schema', () => {
  assertSchema('ReferenceDraftEnvelopeProposed', ex.draft);
  assertSchema('ReferencePlanSaveProposed', ex.save.request);
  assertSchema('ReferenceSavedEnvelopeProposed', ex.save.response);
  assertSchema('ReferenceTripModelProposed', ex.model);
  assertSchema('ReferenceBlockedEnvelopeProposed', ex.blockedQuestion);
  assertSchema('ReferenceBlockedEnvelopeProposed', ex.blockedPartial);
  assertSchema('ReferenceTripSummaryProposed', ex.summary);
});

test('nothing is booked, and saving is planning at the draft revision', () => {
  for (const x of [ex.draft, ex.save.response]) assert.equal(x.bookingExecuted, false);
  assert.equal(ex.save.request.baseRevision, ex.draft.trip.revision);
  assert.equal(ex.save.response.trip.revision, ex.draft.trip.revision + 1);
  assert.equal(ex.model.id, ex.save.response.trip.id);
  assert.equal(Object.hasOwn(schema('ReferenceSavedEnvelopeProposed').properties, 'reviewId'), false);
});

test('a partial plan is not a draft: its missing dates are outside its days', () => {
  const {plan, missingDates} = ex.blockedPartial.outcome;
  const present = new Set(plan.days.map(d => d.date));
  assert.ok(missingDates.length > 0 && missingDates.every(d => !present.has(d)));
  assert.deepEqual([...missingDates].sort((a, b) => a.localeCompare(b)), missingDates);
});

test('the summary leaves what the record does not hold empty, not zero', () => {
  const s = ex.summary;
  for (const k of ['book', 'link', 'manage']) assert.deepEqual(s.stages[k], {done: null, total: null});
  assert.equal(s.travelers, null);
  assert.equal(s.actionCount, 0);
});

