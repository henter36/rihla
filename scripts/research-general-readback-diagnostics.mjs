// Private replay diagnostics only. No dispatch, source lookup, persistent
// edit, or new conditions on accepting a model plan.
import {reviewGeneralJourneyResponse} from '../server/reference-general-journey-review.mjs';
import {reviewStoredGeneralPlan} from '../server/reference-general-trip-record.mjs';
import {safeGeneralDraftEdit} from '../server/reference-general-draft-edit.mjs';
import {normalizeWholeReferenceEndpoints} from '../server/reference-whole-endpoint-aliases.mjs';
import {wholeDailyBindingContext} from '../server/reference-whole-journey-diagnostics.mjs';
import {sameGeneralPlace,matchingGeneralHotel} from '../server/reference-general-place-identity.mjs';
import {isTravelerAnswerSnapshot} from '../server/reference-traveler-answer-snapshot.mjs';
import {readTravelerAnswer} from '../server/reference-traveler-answer-read.mjs';
import {projectTravelerAnswer} from '../server/reference-traveler-answer-projection.mjs';
import {nativeAnswerContentDiagnostics} from './research-native-answer-diagnostics.mjs';

const DAY=86400000;
const sampleOffsets=[15,-15,30,-30];
const sampleLimit=64;
function single(rows){
 return rows.length===1?rows[0]:null;
}
function dayNumber(item,days){
 const matched=days.filter(day=>item.dayId===day.id||item.dayId==null&&
  (item.subjectId===day.id||[...day.visits,...day.legs,...day.preliminaryOptions].some(row=>row.id===item.subjectId)));
 return matched.length===1?days.indexOf(matched[0])+1:null;
}
function blockerReport(items,days){
 // Only codes emitted by server review and day ordinals; no subject IDs,
 // addresses, source URLs, travel dates, or model free text.
 return items.map(item=>({code:item.code,dayNumber:dayNumber(item,days)}));
}
function adaptedJourney(journey){
 return {...journey,generalTopology:true,
  travelSegments:[journey.outbound.segment,...journey.intercity,journey.return.segment].filter(Boolean)};
}
function missingNightBinding(journey,day){
 const binding=single(journey.dayBindings.filter(b=>b.dayId===day.id));
 if(!binding||binding.lodgingGroupId===null)return null;
 const group=single(journey.lodging.filter(g=>g.id===binding.lodgingGroupId));
 if(!group||group.nights.includes(day.date))return null;
 return {binding,group};
}
function checkoutReport({journey,day,rawDay,previous,entry,daily,dayNumber}){
 const {binding,group}=entry;
 const stop=single(journey.stops.filter(s=>s.id===binding.stopId));
 const option=single(group.options.filter(o=>o.id===group.chosenOptionId));
 const priorBinding=previous?single(journey.dayBindings.filter(b=>b.dayId===previous.id)):null;
 const consecutive=previous!=null&&Date.parse(day.date)-Date.parse(previous.date)===DAY;
 return {dayNumber,acceptedByReview:daily.checkout.has(binding),
  departureDateMatches:stop!==null&&day.date===stop.departureDate,groupMatchesStop:group.stopId===binding.stopId,
  lastNightIsDayBefore:Date.parse(day.date)-Date.parse(group.nights.at(-1))===DAY,
  previousDayConsecutive:consecutive,previousDaySameGroup:priorBinding?.lodgingGroupId===group.id,
  previousDaySameStop:priorBinding?.stopId===binding.stopId,
  chosenOptionPresent:option!==null,previousSelectedSameOption:option!==null&&previous!=null&&daily.hotels.get(previous.id)===option.id,
  startMatchesIdentity:option!==null&&(sameGeneralPlace(day.startPlace,option)||matchingGeneralHotel(day.startPlace,option)),
  rawOptionLeg:option!==null&&rawDay.legs.some(l=>l.fromId===option.id||l.toId===option.id),
  normalizedOptionLeg:option!==null&&day.legs.some(l=>l.fromId===option.id||l.toId===option.id)};
}
function checkoutReports(claims){
 const journey=adaptedJourney(claims.journey);
 const normalized=normalizeWholeReferenceEndpoints({journey,days:claims.days}).plan.days;
 const daily=wholeDailyBindingContext(journey,normalized);
 return normalized.flatMap((day,i)=>{
  const entry=missingNightBinding(journey,day);
  return entry?[checkoutReport({journey,day,rawDay:claims.days[i],previous:normalized[i-1],entry,daily,dayNumber:i+1})]:[];
 });
}
function sampleCandidates(days){
 const byDay=days.map((day,i)=>day.visits.filter(v=>v.kind==='place'&&v.protectedActivityId===null)
  .flatMap(v=>sampleOffsets.map(offset=>({dayIndex:i,visitId:v.id,proposedStart:v.start+offset}))
   .filter(c=>c.proposedStart>=day.start&&c.proposedStart+v.durationMinutes<=day.end)));
 // Sample across days before exhausting candidates on the earliest day.
 return byDay.flatMap(items=>items.map((candidate,rank)=>({...candidate,rank}))).sort((a,b)=>a.rank-b.rank||a.dayIndex-b.dayIndex);
}
function sampleEdit(snapshot,before,candidate){
 const plan=structuredClone(before.claims),day=plan.days[candidate.dayIndex];
 const visit=single(day.visits.filter(v=>v.id===candidate.visitId));
 if(!visit)return false;
 visit.start=candidate.proposedStart;
 const checked=reviewStoredGeneralPlan({taskIdentity:snapshot.taskIdentity,context:JSON.parse(snapshot.requestBody.input),trip:{plan}});
 return checked.canApprove||safeGeneralDraftEdit(before,checked,new Set([day.id]));
}
function editSample(snapshot,before){
 if(!before.canSaveDraft)return {status:'draft_unavailable',tested:0};
 const candidates=sampleCandidates(before.claims.days);
 // Bound only this optional diagnostic, not the traveler's edit ability.
 // A negative sample is never proof that no valid edit exists.
 let tested=0;
 for(const candidate of candidates.slice(0,sampleLimit)){
  tested++;
  if(sampleEdit(snapshot,before,candidate))return {status:'candidate_found',tested,dayNumber:candidate.dayIndex+1};
 }
 return {status:'no_sample_match',tested,remaining:candidates.length-tested};
}
// Count what the archived model actually returned. Do not infer that flight
// or lodging was necessary, or turn a missing option into a new blocker.
function segmentChoices(segment){
 const options=segment?[segment,...segment.alternatives]:[];
 return {segmentProvided:segment!==null,mode:segment?.mode??null,
  alternatives:segment?.alternatives.length??0,flightOptions:options.filter(option=>option.mode==='flight').length,
  pricesProvided:options.filter(option=>option.cost!==null).length,pricesUnknown:options.filter(option=>option.cost===null).length,
  durationsUnknown:options.filter(option=>option.durationMinutes===null).length,
  departTimeKnown:segment?.departAt!=null,arriveTimeKnown:segment?.arriveAt!=null};
}
function travelChoices(journey){
 const groups=journey.lodging,options=groups.flatMap(group=>group.options);
 return {outbound:segmentChoices(journey.outbound.segment),return:segmentChoices(journey.return.segment),
  intercity:journey.intercity.map(segment=>segmentChoices(segment)),
  lodging:{groups:groups.length,nights:groups.reduce((count,group)=>count+group.nights.length,0),options:options.length,
   groupsWithoutOptions:groups.filter(group=>group.options.length===0).length,
   selectionsUnknown:groups.filter(group=>group.chosenOptionId===null).length,
   pricesUnknown:options.filter(option=>option.pricePerNight===null).length,
   addressesUnknown:options.filter(option=>option.address===null).length}};
}
function planDetails(snapshot,review){
 const days=review.claims?.days??[];
 const report={approvalBlockers:blockerReport(review.approvalBlockers,days),draftBlockers:blockerReport(review.draftBlockers,days),
  dayCount:days.length,travelChoices:null,checkoutBindings:[],editSample:{status:'not_a_plan',tested:0}};
 if(!review.claims?.journey)return report;
 // An auxiliary probe failing must never turn a valid original into a
 // malformed model response or drop the original review status.
 try{report.travelChoices=travelChoices(review.claims.journey)}catch{report.travelChoicesDiagnosticUnavailable=true}
 try{report.checkoutBindings=checkoutReports(review.claims)}catch{report.checkoutDiagnosticUnavailable=true}
 try{report.editSample=editSample(snapshot,review)}catch{report.editSample={status:'diagnostic_unavailable'}}
 return report;
}
function summarizeTravelerAnswer(snapshot,response){
 try{
  const answer=readTravelerAnswer(snapshot,response),projected=projectTravelerAnswer(answer,snapshot.context);
  const report={status:projected.review.conflicts.length?'review_needed':'conditional',canSave:false,canSaveDraft:true,canApprove:false,
   issues:projected.review.conflicts.map(item=>item.code),pending:projected.review.unresolved.map(item=>item.code),
   dayCount:answer.days.length,task:'traveler_answer',content:null};
  // Optional reporting must never change existing acceptance or validity.
  try{report.content=nativeAnswerContentDiagnostics(answer,projected.view)}
  catch{report.contentDiagnosticUnavailable=true}
  return report;
 }catch{
  return {status:'review_needed',canSave:false,canSaveDraft:false,canApprove:false,issues:['GENERAL_MODEL_RESPONSE_INVALID'],pending:[],dayCount:0,task:'traveler_answer'};
 }
}
export function summarizeGeneralReadback(snapshot,response){
 if(!response)return null;
 if(isTravelerAnswerSnapshot(snapshot))return summarizeTravelerAnswer(snapshot,response);
 let review;
 try{review=reviewGeneralJourneyResponse(snapshot,response)}
 catch{return {status:'review_needed',canSave:false,canSaveDraft:false,canApprove:false,
  issues:['GENERAL_MODEL_RESPONSE_INVALID'],pending:[],approvalBlockers:[{code:'GENERAL_MODEL_RESPONSE_INVALID',dayNumber:null}],
  draftBlockers:[{code:'GENERAL_MODEL_RESPONSE_INVALID',dayNumber:null}],dayCount:0,travelChoices:null,checkoutBindings:[],editSample:{status:'not_a_plan',tested:0}}}
 return {status:review.status,canSave:review.canSave,canSaveDraft:review.canSaveDraft,canApprove:review.canApprove,
  issues:review.issues.map(x=>x.code),pending:review.pending.map(x=>x.code),...planDetails(snapshot,review)};
}
