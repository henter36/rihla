import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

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

test('643: read-only projection leaves the legacy and partial plan versions intact', () => {
  assert.equal(schema('ReferencePlanV2Proposed').properties.version.const, 2);
  assert.equal(schema('ReferencePartialPlanV3Proposed').properties.version.const, 3);
  const projection = schema('PartialDisplayProjectionProposed');
  assert.equal(projection['x-status'], 'proposed');
  assert.equal(projection.additionalProperties, false);
  for (const view of [preview, held, longer, reopened]) {
    assert.deepEqual(Object.keys(view).sort(), [...projection.required].sort());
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
    assert.equal(leg.status, status);
    assert.deepEqual(Object.keys(leg).sort(), [...branch.required].sort());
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
  }
});

test('643: display example reuses the draft-only receipt and does not suggest another save', () => {
  assert.deepEqual(sample.saveRequest, source.save);
  assert.deepEqual(receipt, source.receipt);
  assert.deepEqual(reopened.trip, receipt.trip);
  assert.equal(reopened.requestId, preview.requestId);
  assert.deepEqual(reopened.days, preview.days);
  assert.deepEqual(reopened.save, {canSaveDraft:false, reason:'already_saved'});
});
