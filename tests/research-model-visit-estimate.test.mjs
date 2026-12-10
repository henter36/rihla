import test from 'node:test';
import assert from 'node:assert/strict';
import {applyModelVisitEstimate} from '../server/research-model-visit-estimate.mjs';
import {normalizeActivities,buildPreview} from '../server/research-plan.mjs';
import {applyReview} from '../server/research-enrich.mjs';
import {reconcileEvidence,reconcileEvidenceWithVisitEstimates,reconcileEvidenceWithEligibleVisitProposals} from '../server/research-unified.mjs';
import {assembleItinerary,normalizeGeneration} from '../server/itinerary-planner.mjs';
import {generationDraftSnapshot,restoreGenerationDraftSnapshot} from '../server/generation-draft-snapshot.mjs';
import {sourceRegistryTemplate} from '../server/research-source-coverage.mjs';

const date='2027-01-02',url='https://example.org/visit';
const input={destination:'Girona',startDate:date,endDate:date,preferences:'family',planning:{basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200}};
function candidate(name='Museum',overrides={}){
 const place='Venue A',quote=name+' — '+place+' — daily 09:00–17:00';
 const item={evidenceId:'e1',quote,name,place,kind:'place',description:'Self-guided visit',scheduleType:'daily',start:'09:00',end:'17:00',hoursEvidence:'09:00–17:00',recurrenceEvidence:'daily',visitMinutes:null,durationEvidence:null,...overrides};
 return normalizeActivities({activities:[item]},[{id:'e1',url,excerpt:quote}],input).cards[0];
}
const proposal={visitMode:'self_guided',minutes:75,reason:'Family-paced visit of the collection'};
const open={activityId:'activity-1',date,state:'open',start:'09:00',end:'17:00',sources:[{url}],evidence:'review'};
test('self-guided places without published durations can reach the existing review and tentative preview',()=>{
 for(const name of ['Museum','Market','Garden']){
  const original=candidate(name),before=JSON.stringify(original);
  assert.equal(original.calendar.visitMinutes,null);
  assert.equal(applyReview([original],[open]).planningCards.length,0);
  const estimated=applyModelVisitEstimate(original,proposal);
  assert.equal(estimated.calendar.visitMinutes,75);
  assert.equal(estimated.calendar.visitDurationBasis,'model_visit_estimate');
  assert.equal(estimated.calendar.visitEstimateReason,proposal.reason);
  assert.deepEqual(estimated.calendar.fieldEvidence,original.calendar.fieldEvidence);
  assert.equal(estimated.calendar.fieldEvidence.duration,undefined);
  assert.equal(JSON.stringify(original),before);
  const {planningCards}=applyReview([estimated],[open]);
  const preview=buildPreview(planningCards,input,input.planning);
  assert.equal(preview.coverage.scheduledActivities,1);
  assert.equal(preview.trip.days[0].activities[0].duration,75);
  assert.equal(preview.canApprove,false);
 }
});
test('an estimate does not change a fixed event, mandatory-duration or unknown visit mode',()=>{
 const event=candidate('Show',{kind:'event',scheduleType:'fixed',date,dateEvidence:null,end:null});
 assert.equal(event.calendar.visitMinutes,null);
 assert.equal(applyModelVisitEstimate(event,proposal),event);
 const place=candidate();
 for(const mode of ['requires_verified_duration','unknown',undefined]){
  assert.equal(applyModelVisitEstimate(place,{...proposal,visitMode:mode}),place);
 }
 const existing={...place,calendar:{...place.calendar,visitMinutes:45}};
 assert.equal(applyModelVisitEstimate(existing,proposal),existing);
 for(const minutes of [null,0,9,361,2.5]){
  assert.equal(applyModelVisitEstimate(place,{...proposal,minutes}),place);
 }
 assert.equal(applyModelVisitEstimate(place,{...proposal,reason:''}),place);
});
test('planning estimate cannot establish opening hours, override closure or a too-short window',()=>{
 const c=applyModelVisitEstimate(candidate(),proposal);
 assert.equal(applyReview([c],[]).planningCards.length,0);
 assert.equal(applyReview([c],[{...open,state:'closed'}]).planningCards.length,0);
 const {planningCards}=applyReview([c],[{...open,end:'09:30'}]);
 assert.equal(buildPreview(planningCards,input,input.planning).coverage.scheduledActivities,0);
});
test('real reconciliation retains direct access restrictions even with an estimated duration',()=>{
 const c=applyModelVisitEstimate(candidate(),proposal);
 const saved={input,result:{cards:[{...c,sourceReview:{observations:[open]}}],supplementalCandidates:[]}};
 const inspection={status:'direct_source_inspection',pages:[{url,format:'html',status:'retrieved',activities:[{activityId:c.id,textEvidence:{matches:[{context:'Museum\nLocation: Venue A\nAccess: permit required',excerpt:'Museum',matchedName:'Museum',page:null}]}}]}]};
 const result=reconcileEvidence(saved,inspection);
 assert.equal(result.summary.scheduled,0);
 assert.ok(result.activities[0].issues.includes('ACCESS_PERMISSION_REVIEW_REQUIRED'));
 assert.equal(result.canApprove,false);
});

test('opt-in reconciliation and durable snapshot preserve estimate provenance without changing the public trip',()=>{
 const c=applyModelVisitEstimate(candidate(),proposal);
 const saved={input,result:{cards:[{...c,sourceReview:{observations:[open]}}],supplementalCandidates:[]}};
 const inspection={status:'direct_source_inspection',pages:[{url,format:'html',status:'retrieved',activities:[{activityId:c.id,textEvidence:{matches:[{context:'Museum\nLocation: Venue A\nHours: 09:00–17:00',excerpt:'Museum',matchedName:'Museum',page:null}]}}]}]};
 assert.equal(reconcileEvidence(saved,inspection).activities[0].planningVisitEstimate,undefined);
 const result=reconcileEvidenceWithVisitEstimates(saved,inspection);
 const record=result.activities[0];
 const estimate={basis:'model_visit_estimate',minutes:75,reason:proposal.reason};
 assert.deepEqual(record.planningVisitEstimate,estimate);
 assert.equal(result.summary.scheduled,1);
 const normalized=normalizeGeneration({requestId:'11111111-1111-4111-8111-111111111111',destination:'Girona',startDate:date,endDate:date,planning:input.planning,consent:true},{now:Date.parse('2026-12-01')});
 const preview=assembleItinerary(normalized,result);
 assert.equal(preview.trip.days[0].activities[0].duration,75);
 assert.equal(preview.trip.days[0].activities[0].planningVisitEstimate,undefined);
 const d={preview,records:result.activities,preferences:normalized.preferences,fixedCandidateIds:[],alternatives:[],approved:false};
 const snapshot=generationDraftSnapshot(d);
 const restored=restoreGenerationDraftSnapshot(JSON.parse(JSON.stringify(snapshot)));
 assert.deepEqual(restored.snapshot.records[0].planningVisitEstimate,estimate);
 assert.equal(restored.preview.trip.days[0].activities[0].duration,75);
 const extra={...record,planningVisitEstimate:{...estimate,raw:'RAW-MARKER'}};
 assert.deepEqual(generationDraftSnapshot({...d,records:[extra]}).records[0].planningVisitEstimate,estimate);
 const corrupt={...record,planningVisitEstimate:{...estimate,minutes:60}};
 assert.throws(()=>generationDraftSnapshot({...d,records:[corrupt]}),{code:'GENERATION_DRAFT_SNAPSHOT_INVALID'});
});

function eligibilityFixture(lines,{registered=true,observations=[open],retrieved=true}={}){
 const c={...candidate(),modelVisitProposal:{...proposal,status:'pending_eligibility_review'},sourceReview:{observations}};
 const registry=sourceRegistryTemplate(input.destination);registry.languages=['en'];
 if(registered)Object.assign(registry.categories.find(x=>x.category==='organizers'),{access:'public_review_allowed',basis:'synthetic fixture',sources:[{id:'museum',name:'Museum',host:'example.org',pathPrefix:'/visit',language:'en',activityTypes:[],basis:'synthetic'}]});
 const saved={input,sourceRegistry:registry,result:{cards:[c],supplementalCandidates:[]}};
 const inspection={status:'direct_source_inspection',pages:[{url,format:'html',status:retrieved?'retrieved':'unavailable',sha256:'a'.repeat(64),retrievedAt:'2026-12-10T00:00:00Z',activities:[{activityId:c.id,textEvidence:{matches:[{context:['Museum','Location: Venue A','Hours: 09:00–17:00',...lines].join('\n'),excerpt:'Museum',matchedName:'Museum',page:null}]}}]}]};
 return {saved,inspection};
}
test('direct attributed self-guided mode permits tentative scheduling with the model estimate',()=>{
 const {saved,inspection}=eligibilityFixture(['Visit type: self-guided visit']);
 const before=JSON.stringify(saved);
 const result=reconcileEvidenceWithEligibleVisitProposals(saved,inspection);
 assert.equal(result.summary.scheduled,1);
 assert.equal(result.activities[0].planningVisitEstimate.minutes,75);
 assert.equal(result.visitProposalOutcomes[0].status,'tentative_estimate_eligible');
 assert.equal(result.canApprove,false);assert.equal(JSON.stringify(saved),before);
});
test('missing, contradictory, sensitive and unregistered mode evidence remains pending rather than invalid',()=>{
 for(const [lines,options,status] of [
  [[],{},'eligibility_evidence_pending'],
  [['Visit type: self-guided visit'],{registered:false},'eligibility_evidence_pending'],
  [['Visit type: self-guided visit'],{retrieved:false},'eligibility_evidence_pending'],
  [['Visit type: self-guided visit','Visit type: guided tour only'],{},'eligibility_conflict'],
  [['Visit type: mountain route'],{},'eligibility_conflict'],
  [['Visit type: self-guided visit','Access: permit required'],{},'eligibility_conflict']
 ]){
  const {saved,inspection}=eligibilityFixture(lines,options);
  const result=reconcileEvidenceWithEligibleVisitProposals(saved,inspection);
  assert.equal(result.summary.candidates,1);assert.equal(result.summary.scheduled,0);
  assert.equal(result.visitProposalOutcomes[0].status,status);
  assert.equal(result.activities[0].planningVisitEstimate,undefined);
 }
});
test('eligible estimate does not override date closure or absent reviewed opening',()=>{
 for(const observations of [[],[{...open,state:'closed'}]]){
  const {saved,inspection}=eligibilityFixture(['Visit type: self-guided visit'],{observations});
  const result=reconcileEvidenceWithEligibleVisitProposals(saved,inspection);
  assert.equal(result.summary.scheduled,0);assert.equal(result.canApprove,false);
 }
});
