import test from 'node:test';
import assert from 'node:assert/strict';
import {initialCandidateAudit,primaryTraceContext,projectInitialCandidateAudit} from '../server/generation-candidate-audit.mjs';
import {generationDraftSnapshot,restoreGenerationDraftSnapshot} from '../server/generation-draft-snapshot.mjs';
import {restoreDurableDraft} from '../server/generation-durable-coordinator.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {auditPrimaryCandidateDisposition} from '../server/research-candidate-disposition.mjs';
import {assembleItinerary,normalizeGeneration} from '../server/itinerary-planner.mjs';
const date='2026-12-22';
const input=normalizeGeneration({requestId:'11111111-1111-4111-8111-111111111111',destination:'Madrid',startDate:date,endDate:date,planning:{basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},fixedAppointments:[{date,title:'Protected booking',place:'Hotel',start:720,duration:60}],consent:true},{now:Date.parse('2026-12-01')});
const card=(id,name,minutes)=>({id,name,place:name+' venue',status:'tentative_review_window',issues:[],planningVisitMinutes:minutes,planningWindows:{[date]:{start:'09:00',end:'17:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},fields:[]});
const records=[card('activity-1','Museum',60),card('activity-2','Market',600)];
const selected=(i)=>({index:i,disposition:'selected_for_review',candidateId:'activity-'+(i+1),evidenceId:'e'+(i+1)});
const checkpoint={cards:records,generatedCandidates:3,candidateTrace:[selected(0),selected(1),{index:2,disposition:'not_selected',reason:'EVIDENCE_BLOCK_MISSING'}]};
test('actual assembler accounts for scheduled, withheld and unattributed primary candidates without counting bookings',()=>{
 const result={activities:records,preview:{trip:{days:[]}}},preview=assembleItinerary(input,result);
 const audit=auditPrimaryCandidateDisposition(checkpoint,result,preview);
 assert.equal(audit.generatedCandidates,3);
 assert.equal(audit.scheduledTentative,1);
 assert.equal(audit.unaccounted,0);
 assert.deepEqual(audit.rows.map(r=>r.finalDisposition),['scheduled_tentative','withheld','not_selected']);
 assert.equal(audit.availabilityConfirmed,false);
 const booking=preview.trip.days[0].activities.find(a=>a.id==='user-fixed-1');
 assert.equal(booking.start,720);assert.equal(booking.duration,60);
});
test('missing downstream record is explicitly unaccounted instead of invalid',()=>{
 const audit=auditPrimaryCandidateDisposition(checkpoint,{activities:[records[0]]},{trip:{days:[{activities:[{id:'activity-1'}]}]},withheld:[]});
 assert.equal(audit.unaccounted,1);
 assert.equal(audit.rows[1].finalReason,'REVIEW_RECORD_MISSING');
 assert.equal(auditPrimaryCandidateDisposition({},null,null).generatedCandidates,null);
});

test('initial audit is owner-scoped and durable, accounts for an explicit recommendation exclusion and strips extra data',()=>{
 const trace=primaryTraceContext({researchStrategy:'model_first',stages:{'provider:discovery':{value:checkpoint}}});
 assert.deepEqual(trace.primaryDiscoveryTrace.cards,[{id:'activity-1'},{id:'activity-2'}]);
 assert.deepEqual(primaryTraceContext({researchStrategy:'legacy'}),{});
 const raw={activities:records,...trace},result={activities:[records[0]]},preview=assembleItinerary(input,result);
 const audit=initialCandidateAudit(raw,result,preview);
 assert.equal(audit.rows[1].finalReason,'RECOMMENDATION_GATE_EXCLUDED');
 assert.equal(audit.unaccounted,0);
 const draft={preview,records:result.activities,preferences:input.preferences,fixedCandidateIds:[],alternatives:[],approved:false,initialCandidateAudit:{...audit,raw:'RAW-MARKER'}};
 const snapshot=generationDraftSnapshot(draft);
 assert.deepEqual(snapshot.initialCandidateAudit,audit);
 assert.equal(JSON.stringify(snapshot).includes('RAW-MARKER'),false);
 assert.equal(restoreGenerationDraftSnapshot(snapshot).preview.initialCandidateAudit,undefined);
 const store=openOwnedStore(':memory:',{ownerId:'owner_A'});
 try{
  store.claimGenerationJob(input.requestId,'fixture');
  store.completeGenerationJob(input.requestId,{tripId:preview.trip.id,revision:1,expiresAt:Date.now()+60000,draft});
  const stored=store.readGenerationDraft(input.requestId);
  const restored=restoreDurableDraft(stored,{env:{}});
  assert.deepEqual(restored.initialCandidateAudit,audit);
  const edited={...draft,preview:{...preview,trip:{...preview.trip,revision:2}}};
  assert.deepEqual(generationDraftSnapshot(edited).initialCandidateAudit,audit);
 }finally{store.close()}
});
test('initial audit rejects fabricated counts and does not fabricate old trace',()=>{
 const result={activities:records},preview=assembleItinerary(input,result);
 assert.equal(initialCandidateAudit(result,result,preview),null);
 const audit=initialCandidateAudit({...result,primaryDiscoveryTrace:checkpoint},result,preview);
 assert.throws(()=>projectInitialCandidateAudit({...audit,unaccounted:42}),{code:'INVALID_INITIAL_CANDIDATE_AUDIT'});
 assert.throws(()=>projectInitialCandidateAudit({...audit,revision:2}),{code:'INVALID_INITIAL_CANDIDATE_AUDIT'});
});

test('diagnostic faults preserve the assembled draft and do not invent a candidate count',()=>{
 const result={activities:records},preview=assembleItinerary(input,result);
 const corrupt={...checkpoint,generatedCandidates:42};
 const context=primaryTraceContext({researchStrategy:'model_first',stages:{'provider:discovery':{value:corrupt}}});
 assert.deepEqual(context,{primaryTraceDiagnostic:{status:'diagnostic_unavailable',code:'CANDIDATE_TRACE_INVALID'}});
 assert.deepEqual(initialCandidateAudit({...result,...context},result,preview),context.primaryTraceDiagnostic);
 assert.deepEqual(initialCandidateAudit({...result,primaryDiscoveryTrace:corrupt},result,preview),{status:'diagnostic_unavailable',code:'INITIAL_CANDIDATE_AUDIT_INVALID'});
 const audit=initialCandidateAudit({...result,primaryDiscoveryTrace:checkpoint},result,preview);
 const snapshot=generationDraftSnapshot({preview,records,preferences:input.preferences,fixedCandidateIds:[],alternatives:[],approved:false,initialCandidateAudit:{...audit,unaccounted:42,raw:'RAW-MARKER'}});
 assert.deepEqual(snapshot.initialCandidateAudit,{status:'diagnostic_unavailable',code:'INITIAL_CANDIDATE_AUDIT_INVALID'});
 assert.equal(JSON.stringify(snapshot).includes('RAW-MARKER'),false);
 assert.deepEqual(restoreGenerationDraftSnapshot(snapshot).preview.trip,preview.trip);
});
