// Proposed shapes only: prevent drift between the model plan, UI and export.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const yaml=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
const ex=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-journey-envelopes.json',import.meta.url),'utf8'));
function schema(name){
 const line=yaml.split('\n').find(l=>l.startsWith('    '+name+': '));
 assert.ok(line,name);
 return JSON.parse(line.slice(name.length+6));
}
test('reference journey envelope examples keep required fields and discriminants',()=>{
 const pairs=[['draft','ReferenceDraftEnvelopeProposed'],['approve','ReferencePlanSaveProposed'],['saved','ReferenceSavedEnvelopeProposed'],['model','ReferenceSavedModelProposed'],['needsInput','ReferenceJobNeedsInputProposed'],['partial','ReferenceJobPartialProposed'],['privacyDraft','ReferencePrivacyDraftProposed'],['privacyOutcome','ReferencePrivacyOutcomeProposed'],['privacyPartial','ReferencePrivacyOutcomeProposed'],['privacySavedTrip','ReferencePrivacySavedTripProposed']];
 for(const [key,name] of pairs){
  const s=schema(name);
  assert.equal(s['x-status'],'proposed');
  assert.deepEqual(new Set(Object.keys(ex[key])),new Set(s.required),key);
  for(const [field,definition] of Object.entries(s.properties)){
   if(Object.hasOwn(definition,'const')){assert.equal(ex[key][field],definition.const,key+'.'+field)}
  }
 }
});
test('the example keeps the plan and identity across approval, reopening and export',()=>{
 assert.equal(ex.approve.baseRevision,ex.draft.trip.revision);
 assert.equal(ex.saved.trip.revision,ex.draft.trip.revision+1);
 assert.equal(ex.saved.trip.id,ex.draft.trip.id);
 assert.equal(ex.model.id,ex.saved.trip.id);
 assert.equal(ex.model.revision,ex.saved.trip.revision);
 assert.deepEqual(ex.model.referencePlan,ex.draft.referencePlan);
 assert.deepEqual(ex.privacyDraft.referencePlan,ex.draft.referencePlan);
 assert.deepEqual(ex.privacySavedTrip.trip,{id:ex.model.id,revision:ex.model.revision,referencePlan:ex.model.referencePlan});
 assert.equal(ex.privacyDraft.expiresAt,ex.draft.expiresAt);
 assert.deepEqual(ex.privacyPartial.outcome,ex.partial.outcome);
 assert.ok(ex.partial.outcome.missingDates.every(date=>!ex.partial.outcome.plan.days.some(day=>day.date===date)));
});
test('native trip list example uses existing summary fields without fictitious counts',()=>{
 const summary=ex.summary,days=ex.model.referencePlan.days;
 assert.ok(schema('TripSummary').required.every(key=>Object.hasOwn(summary,key)));
 assert.equal(schema('ReferenceTripSummaryProposed')['x-status'],'proposed');
 assert.equal(summary.kind,'private_reference_trip');
 assert.equal(summary.id,ex.model.id);
 assert.equal(summary.revision,ex.model.revision);
 assert.equal(summary.startDate,days[0].date);
 assert.equal(summary.endDate,days.at(-1).date);
 assert.equal(summary.travelers,null);
 for(const stage of ['book','link','manage']){assert.deepEqual(summary.stages[stage],{done:null,total:null})}
});
