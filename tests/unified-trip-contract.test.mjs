import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {test} from 'node:test';

const contract = readFileSync(new URL('../contracts/openapi.yaml', import.meta.url), 'utf8');
const sample = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-flexible.json', import.meta.url), 'utf8'));
function schema(name) {
  const line = contract.split('\n').find(l => l.startsWith('    ' + name + ': '));
  assert.ok(line, name);
  return JSON.parse(line.slice(line.indexOf(': ') + 2));
}

test('flexible trip contracts are proposed and existing dated input still requires both dates (#598)', () => {
  for (const name of ['UnifiedTripTimingProposed','UnifiedTripRequestProposed','UnifiedFlexiblePlanProposed','UnifiedTripOutcomeProposed','UnifiedTripConversionProposed']) {
    assert.equal(schema(name)['x-status'], 'proposed');
  }
  for (const name of ['GenerationInput','ReferenceGenerationInputV2Proposed']) {
    const required = schema(name).required;
    assert.ok(required.includes('startDate'));
    assert.ok(required.includes('endDate'));
  }
});

test('undated, single anchor and holiday window are different from actual travel dates', () => {
  assert.equal(sample.request.timing.startDate, null);
  assert.equal(sample.request.timing.endDate, null);
  assert.equal(sample.oneDate.timing.startDate, '2026-12-20');
  assert.equal(sample.oneDate.timing.endDate, null);
  assert.equal(sample.holidayWindow.timing.startDate, null);
  assert.equal(sample.holidayWindow.timing.endDate, null);
  assert.ok(sample.holidayWindow.timing.window.startDate);
});

test('flexible plan is not a dated itinerary or confirmed booking', () => {
  assert.equal(sample.flexible.kind, 'flexible');
  assert.equal(sample.flexible.readiness, 'conditional');
  assert.equal(sample.flexible.bookingExecuted, false);
  assert.equal(sample.flexible.plan.estimatedCost, null);
  assert.ok(sample.flexible.plan.unknownCosts.length);
  assert.ok(!Object.hasOwn(sample.flexible.plan, 'days'));
  assert.equal(sample.discovery.kind, 'discovery');
  assert.ok(!Object.hasOwn(sample.discovery, 'plan'));
});

test('conversion preserves draft and saved trip identity and uses a new request', () => {
  assert.equal(sample.conversion.draftId, sample.flexible.draftId);
  assert.equal(sample.conversion.baseRevision, sample.flexible.revision);
  assert.notEqual(sample.conversion.requestId, sample.request.requestId);
  assert.equal(sample.datedHandoff.tripId, sample.conversion.tripId);
  assert.equal(sample.datedHandoff.draftId, sample.conversion.draftId);
  assert.equal(sample.datedHandoff.input.requestId, sample.conversion.requestId);
  assert.equal(sample.datedHandoff.input.startDate, sample.conversion.startDate);
  assert.equal(sample.datedHandoff.input.endDate, sample.conversion.endDate);
  assert.equal(sample.datedHandoff.readiness, 'not_ready');
  assert.equal(sample.datedHandoff.bookingExecuted, false);
});

test('outcome schema discriminates every variant and refuses a claim of booking execution', () => {
  const variants = schema('UnifiedTripOutcomeProposed').oneOf;
  assert.deepEqual(variants.map(s => s.properties.kind.const), ['discovery','flexible','dated_handoff','clarification','service','failed']);
  for (const s of variants) {
    assert.equal(s.additionalProperties, false);
    assert.equal(s.properties.bookingExecuted.const, false);
  }
  const handoff = variants.find(s => s.properties.kind.const === 'dated_handoff');
  assert.equal(handoff.properties.input.$ref, '#/components/schemas/ReferenceGenerationInputV2Proposed');
});

const lifecycle = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-lifecycle.json', import.meta.url), 'utf8'));

test('saved flexible plan retains independent identity and context', () => {
  const s = lifecycle.savedFlexible;
  assert.equal(s.kind, 'flexible');
  assert.equal(s.id, lifecycle.conversion.tripId);
  assert.equal(s.revision, lifecycle.conversion.baseRevision);
  assert.equal(s.draftId, lifecycle.conversion.draftId);
  assert.equal(s.timing.startDate, null);
  assert.equal(s.timing.endDate, null);
  assert.notEqual(s.id, s.draftId);
  assert.equal(lifecycle.save.tripId, null);
  assert.equal(lifecycle.save.baseRevision, null);
  assert.ok(!Object.hasOwn(s, 'authorizationRef'));
});

test('conversion preview reuses the #596 journey schema and original revision', () => {
  const s = lifecycle.savedFlexible;
  const p = lifecycle.preview;
  assert.equal(p.tripId, s.id);
  assert.equal(p.baseRevision, s.revision);
  assert.equal(p.requestId, lifecycle.conversion.requestId);
  assert.equal(p.journey.startDate, lifecycle.conversion.startDate);
  assert.equal(p.journey.endDate, lifecycle.conversion.endDate);
  assert.equal(p.timing.startDate, p.journey.startDate);
  assert.equal(p.timing.endDate, p.journey.endDate);
  assert.deepEqual(p.protectedBookingRefs, s.context.protectedBookingRefs);
  assert.equal(p.bookingExecuted, false);
  assert.equal(schema('UnifiedDatedPreviewProposed').properties.journey.$ref, '#/components/schemas/ReferenceWholeJourneyV2Proposed');
});

test('approval and rejection bind to the preview and only approval advances the saved example', () => {
  const {savedFlexible: s, preview: p, approve, reject, savedDated: d} = lifecycle;
  assert.equal(reject.decision, 'reject');
  assert.equal(approve.decision, 'approve');
  for (const decision of [approve, reject]) {
    assert.equal(decision.baseRevision, s.revision);
    assert.equal(decision.previewId, p.previewId);
    assert.equal(decision.tripId, s.id);
  }
  assert.notEqual(approve.requestId, reject.requestId);
  assert.equal(d.id, s.id);
  assert.equal(d.revision, s.revision + 1);
  assert.equal(d.draftId, s.draftId);
  assert.deepEqual(d.context, s.context);
  assert.deepEqual(d.journey, p.journey);
  assert.equal(d.bookingExecuted, false);
});
