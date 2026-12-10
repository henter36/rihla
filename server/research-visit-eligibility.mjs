// #278: first offline eligibility slice, based on the existing attributed
// direct observations. No new source reader, no assumption from place names.
// Positive mode is not proof of unrestricted access or general safety.
import {attributeSourceFields} from './research-source-fields.mjs';
import {applyModelVisitEstimate} from './research-model-visit-estimate.mjs';
import {registeredSourceScope} from './research-source-coverage.mjs';
function primaryObservation(f,saved){
 if(!f.sha256||!f.retrievedAt)return false;
 const scope=registeredSourceScope(saved.sourceRegistry,saved.input.destination,f.url);
 return ['organizers','local_institutions'].includes(scope?.category);
}
function decide(card,record,saved){
 const proposal=card.modelVisitProposal;
 if(proposal?.status!=='pending_eligibility_review')return {card,status:'no_pending_proposal'};
 const fields=(record?.fields??[]).filter(f=>f.sourcePeriodYear===null);
 const modes=fields.filter(f=>f.field==='reportedVisitMode');
 const conflicts=record?.conflictingFields??[];
 if(conflicts.length||modes.some(f=>f.value!=='self_guided_reported')||fields.some(f=>f.field==='placeAccess'&&f.value==='restricted_access_reported')){
  return {card,status:'eligibility_conflict'};
 }
 if(!modes.some(f=>f.value==='self_guided_reported'&&primaryObservation(f,saved))){
  return {card,status:'eligibility_evidence_pending'};
 }
 const estimated=applyModelVisitEstimate(card,proposal);
 return estimated===card?{card,status:'proposal_not_applicable'}:{card:estimated,status:'tentative_estimate_eligible'};
}
export function projectEligibleVisitEstimates(saved,inspection){
 const direct=attributeSourceFields(saved,inspection);
 const byId=new Map(direct.activities.map(a=>[a.activityId,a]));
 const outcomes=[];
 const project=card=>{
  const decision=decide(card,byId.get(card.id),saved);
  if(card.modelVisitProposal)outcomes.push({activityId:card.id,status:decision.status});
  return decision.card;
 };
 const result={...saved.result,cards:saved.result.cards.map(card=>project(card)),supplementalCandidates:(saved.result.supplementalCandidates??[]).map(card=>project(card))};
 return {saved:{...saved,result},outcomes};
}
