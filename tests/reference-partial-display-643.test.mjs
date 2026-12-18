import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateAgainst} from './helpers/contract-schema.mjs';

const read = path => readFileSync(new URL('../contracts/' + path, import.meta.url), 'utf8');
const lines = read('openapi.yaml').split('\n');
const schema = name => {
  const prefix = '    ' + name + ': ';
  return JSON.parse(lines.find(line => line.startsWith(prefix)).slice(prefix.length));
};
const sample = JSON.parse(read('examples/proposed/reference-partial-display.json'));
const source = JSON.parse(read('examples/proposed/reference-partial-schedule-v3.json'));
const {preview, inboundVariants, held, longer, reopened, receipt} = sample;
const slot = view => view.days[0].entries[2].slot;
const ok = (name, value) => assert.deepEqual(validateAgainst(name, value), [], name);
const bad = (name, value) => assert.notDeepEqual(validateAgainst(name, value), [], name);
const entryId = entry => entry.kind === 'tentative' ? entry.id : entry.slot.snapshot?.localId ?? null;
const pair = leg => [leg.fromId, leg.toId];

// The schema has no cross-object comparison primitive. These fixture assertions check
// the complete ordered projection independently from the shapes.
function checkDayAdjacency(day) {
  const expected = [];
  for (let i = 1; i < day.entries.length; i++) {
    const previous = entryId(day.entries[i - 1]);
    const next = day.entries[i];
    const current = entryId(next);
    if (next.kind === 'protected' && current !== null) {
      if (previous === null) assert.equal(next.slot.inbound, null);
      else assert.deepEqual(pair(next.slot.inbound), [previous, current]);
    } else if (previous !== null && current !== null) {
      expected.push([previous, current]);
    }
  }
  assert.deepEqual(day.legs.map(leg => pair(leg)), expected);
}

test('643: read-only projection leaves the legacy and partial plan versions intact', () => {
  assert.equal(schema('ReferencePlanV2Proposed').properties.version.const, 2);
  assert.equal(schema('ReferencePartialPlanV3Proposed').properties.version.const, 3);
  const projection = schema('PartialDisplayProjectionProposed');
  assert.equal(projection['x-status'], 'proposed');
  assert.equal(projection.additionalProperties, false);
  for (const view of [preview, held, longer, reopened]) {
    ok('PartialDisplayProjectionProposed', view);
    assert.deepEqual(new Set(Object.keys(view)), new Set(projection.required));
    view.days.forEach(day => checkDayAdjacency(day));
    assert.equal(view.total, null);
    assert.equal(view.readiness, 'draft');
    assert.equal(view.canApprove, false);
    assert.equal(view.bookingExecuted, false);
  }
});

test('643: each leg preserves its anchors, clock evidence and the protected slot', () => {
  const {snapshot} = slot(preview);
  const appointment = source.ownedAppointments[0];
  const gap = source.draft.referencePlan.days[0].legs[2];
  assert.equal(snapshot.ref, appointment.id);
  for (const field of ['date','zone','title','place','start','durationMinutes']) {
    assert.equal(snapshot[field], appointment[field]);
  }
  assert.equal(snapshot.start, 870);
  assert.equal(snapshot.durationMinutes, 90);
  assert.equal(snapshot.localId, gap.toId);
  const variants = schema('PartialDisplayInboundProposed').oneOf;
  assert.equal(variants.length, 4);
  for (const [status, leg] of Object.entries(inboundVariants)) {
    const branch = variants.find(b => b.properties.status.const === status);
    ok('PartialDisplayInboundProposed', leg);
    assert.equal(leg.status, status);
    assert.deepEqual(new Set(Object.keys(leg)), new Set(branch.required));
    assert.deepEqual([leg.id,leg.fromId,leg.toId], [gap.id,gap.fromId,gap.toId]);
    assert.equal(leg.mode, null);
    assert.equal(leg.departAt, null);
    assert.equal(leg.durationMinutes, status === 'estimated' ? 25 : null);
  }
  assert.equal(inboundVariants.unknown.arriveAt, null);
  assert.equal(inboundVariants.estimated.arriveAt, null);
  assert.equal(inboundVariants.conflict.arriveAt - snapshot.start, 15);
  assert.equal(snapshot.start - inboundVariants.verified.arriveAt, 30);
  assert.equal(preview.days[1].entries[0].start, 600);
});

test('643: withdrawn appointment cannot be saved or exposed, and uncovered days stay empty', () => {
  assert.deepEqual(slot(held), {binding:'withdrawn', snapshot:null, inbound:null});
  assert.deepEqual(held.save, {canSaveDraft:false, reason:'record_review'});
  assert.equal(JSON.stringify(held).includes(slot(preview).snapshot.ref), false);
  assert.deepEqual(held.days[1], preview.days[1]);
  assert.deepEqual(longer.days.slice(0,2), preview.days);
  assert.deepEqual(longer.days.map(d => d.date), [22,23,24,25].map(day => '2026-12-' + day));
  for (const day of longer.days.slice(2)) {
    assert.equal(day.coverage, 'uncovered');
    assert.deepEqual(day.entries, []);
    assert.deepEqual(day.legs, []);
  }
});

test('643: display example reuses the draft-only receipt and does not suggest another save', () => {
  ok('ReferencePartialSaveV3Proposed', sample.saveRequest);
  ok('ReferencePartialSavedEnvelopeV3Proposed', receipt);
  assert.deepEqual(sample.saveRequest, source.save);
  assert.deepEqual(receipt, source.receipt);
  assert.deepEqual(reopened.trip, receipt.trip);
  assert.equal(reopened.requestId, preview.requestId);
  assert.deepEqual(reopened.days, preview.days);
  assert.deepEqual(reopened.save, {canSaveDraft:false, reason:'already_saved'});
});


test('643: ordinary links use source anchors and marked estimates, not invented arrivals or verified modes', () => {
  for (const day of preview.days) {
    const sourceDay = source.draft.referencePlan.days.find(d => d.date === day.date);
    for (const leg of day.legs) {
      const original = sourceDay.legs.find(l => l.id === leg.id);
      assert.deepEqual(pair(leg), pair(original));
      assert.equal(original.duration.basis, 'model_estimate');
      assert.equal(leg.status, 'estimated');
      assert.equal(leg.mode, original.mode);
      assert.equal(leg.durationMinutes, original.durationMinutes);
      assert.equal(leg.departAt, null);
      assert.equal(leg.arriveAt, null);
      ok('PartialDisplayInboundProposed', leg);
    }
  }
  assert.deepEqual(preview.days.flatMap(d => d.legs.map(l => [l.id, l.mode, l.durationMinutes])),
    [['l2', 'walk', 15], ['l4', 'walk', 10], ['l7', 'transit', 20]]);
  const hidden = held.days[0];
  assert.deepEqual(hidden.legs.map(l => l.id), ['l2']);
  assert.equal(JSON.stringify(held).includes('"v3"'), false);
  for (const links of [[preview.days[0].legs[1], preview.days[0].legs[0]],
    [preview.days[0].legs[0], preview.days[0].legs[1], slot(preview).inbound]]) {
    assert.throws(() => checkDayAdjacency({...preview.days[0], legs: links}));
  }
  assert.throws(() => checkDayAdjacency({...hidden, legs: preview.days[0].legs}));
});

test('643: shared schema rejects fabricated unknowns, unproved arrivals and hidden appointment disclosure', () => {
  bad('PartialDisplayInboundProposed', {...inboundVariants.unknown, mode: 'walk'});
  bad('PartialDisplayInboundProposed', {...inboundVariants.unknown, durationMinutes: 0});
  bad('PartialDisplayInboundProposed', {...inboundVariants.estimated, arriveAt: 865});
  bad('PartialDisplayInboundProposed', {...inboundVariants.verified, evidenceRef: ''});
  const {checkedAt, ...unproved} = inboundVariants.conflict;
  bad('PartialDisplayInboundProposed', unproved);
  const wrongMode = {...preview.days[0].legs[0], mode: 'invented'};
  bad('PartialDisplayInboundProposed', wrongMode);
  bad('PartialDisplaySlotProposed', {binding:'not_owned', snapshot:null, inbound:null});
  const mismatch = {binding:'mismatch', snapshot:null, inbound:null};
  ok('PartialDisplaySlotProposed', mismatch);
  bad('PartialDisplaySlotProposed', {...mismatch, snapshot:slot(preview).snapshot});
  bad('PartialDisplaySlotProposed', {...mismatch, inbound:slot(preview).inbound});
  bad('PartialDisplayProjectionProposed', {...held, save:{canSaveDraft:true, reason:null}});
  bad('PartialDisplayDayProposed', {...longer.days[2], legs:[inboundVariants.unknown]});
  const {legs, ...oldDay} = preview.days[0];
  bad('PartialDisplayDayProposed', oldDay);
});

test('643: authorized record title flag is explicit and not exposed on a blocked slot', () => {
  const {snapshot} = slot(preview);
  assert.equal(snapshot.titleFromRecord, false);
  const variant = sample.titleFromRecordVariant;
  assert.notEqual(variant.modelTitle, variant.snapshot.title);
  assert.equal(variant.snapshot.title, source.ownedAppointments[0].title);
  assert.equal(variant.snapshot.titleFromRecord, true);
  ok('PartialDisplaySnapshotProposed', variant.snapshot);
  const {titleFromRecord, ...withoutFlag} = snapshot;
  bad('PartialDisplaySnapshotProposed', withoutFlag);
  bad('PartialDisplaySnapshotProposed', {...snapshot, titleFromRecord:'true'});
  bad('PartialDisplaySlotProposed', {...slot(held), titleFromRecord:true});
});
