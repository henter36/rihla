// Adapt the authenticated V4 HTTP responses to existing traveler views.
// No local trip persistence, no reconstruction from a profile or approval body.
import {savedForSession} from './date-conversion-web.mjs';
import {periodDisplay,answerSummary,answerModel,saveAnswer,changeAnswer,requireWritable} from './traveler-answer-session.mjs';
import {isDeepStrictEqual} from 'node:util';
import {projectUnverifiedReferenceDraft} from '../../server/reference-draft-projection.mjs';

import decisions from '../ui/general-readiness.cjs';
import planCoverage from '../ui/plan-coverage.cjs';
import {modelDetails,optionSources} from './general-model-details.mjs';
import {displayDays} from './general-display-endpoints.mjs';
import {normalizeWholeReferenceEndpoints} from '../../server/reference-whole-endpoint-aliases.mjs';

function requireMatch(ok){
 if(!ok)throw Object.assign(new Error('Rehearsal readback mismatch'),{status:409});
}
function projected(claims,input,endpoints,mode,response,proposal){
 requireMatch(claims?.schemaVersion===4&&claims.result==='plan');
 const days=endpoints===undefined?legacyDays(claims):displayDays(claims.days,endpoints);
 const {plan}=projectUnverifiedReferenceDraft({...claims,days},{retainEvents:true});
 const dateProposal=claims.dateProposal??proposal;
 const sources=optionSources(claims.journey);
 const route=JSON.parse(JSON.stringify(claims.journey,(key,value)=>key==='citations'?[]:value));
 return {...route,version:mode==='operator'?'general-v4':'synthetic-rehearsal',referencePlan:plan,modelDetails:modelDetails(claims,response),
  ...(sources.length?{optionSources:sources}:{}),
  ...(dateProposal?{dateProposal}:{}),
  startDate:dateProposal?.startDate??input.startDate,endDate:dateProposal?.endDate??input.endDate,travelers:input.travelers??null,
  windows:input.travelerScenario??{},bookingExecuted:false};
}
function legacyDays(claims){
 // Mirror the server's V4 review on a display copy. Keep stored claims intact.
 const route=structuredClone(claims.journey);
 const journey={...route,generalTopology:true,
  travelSegments:[route.outbound.segment,...route.intercity,route.return.segment].filter(Boolean)};
 const {days}=normalizeWholeReferenceEndpoints({journey,days:structuredClone(claims.days)}).plan;
 return days;
}
function mediaFor(activityMedia,requestId){
 if(!Array.isArray(activityMedia))return {};
 const rows=activityMedia.filter(row=>row?.requestId===requestId);
 return rows.length?{activityMedia:rows}:{};
}
// Resolve against the current view, not the original slot of a replaced
// activity. The library belongs to the launcher, never the request body.
async function displayed(host,model){
 const output={...model};
 delete output.activityMedia;
 if(model.status!=='projected'||!host.libraryIndex||!host.travelerAnswerMedia)return output;
 try{
  let rows=await host.travelerAnswerMedia(structuredClone(model.view),host.libraryIndex);
  if(host.photos)rows=host.photos.decorate(model,rows);
  if(Array.isArray(rows)&&rows.length)output.activityMedia=rows;
 }catch{
  // Photos are optional. Keep the text and the verified save snapshot intact.
 }
 return output;
}
function summary({id,revision,requestId,journey:j,decision}){
 const days=j.referencePlan.days;
 return {id,revision,requestId,kind:'private_reference_trip',destination:j.stops.map(s=>s.city).join(' — '),
  draftStage:decision?.stage,proposedDates:Boolean(j.dateProposal),
  phase:'before',startDate:j.startDate,endDate:j.endDate,zone:days[0].zone,
  travelers:j.travelers?j.travelers.adults+j.travelers.children:null,travelerParty:j.travelers,
  stages:{plan:planCoverage(j).progress,book:{done:null,total:null},link:{done:null,total:null},
   manage:{done:null,total:null}},actionCount:0,image:null};
}
function eligible(review){
 return review?.status==='conditional'&&review.canSave===true&&review.issues.length===0;
}
function impactFor(journey,command){
 const {activityId,proposedStart}=command;
 const day=journey.referencePlan.days.find(d=>d.visits.some(v=>v.id===activityId));
 const visit=day?.visits.find(v=>v.id===activityId);
 requireMatch(visit?.kind==='place'&&visit.protectedActivityId===null);
 const next=day.visits[day.visits.indexOf(visit)+1];
 const legs=day.legs.filter(l=>l.fromId===activityId||l.toId===activityId).map(l=>{
  const times={departAt:l.departAt,arriveAt:l.arriveAt};
  return {id:l.id,mode:l.mode,durationMinutes:l.durationMinutes,before:times,after:times,changed:false};
 });
 const outgoing=day.legs.find(l=>l.fromId===activityId);
 requireMatch(legs.length===2&&outgoing);
 const stamp=outgoing.departAt;
 const departure=stamp===null?null:Number(stamp.slice(11,13))*60+Number(stamp.slice(14,16));
 const proposedEnd=proposedStart+visit.durationMinutes;
 requireMatch(departure===null||departure>=proposedEnd);
 return {dayId:day.id,previousStart:visit.start,proposedStart,proposedEnd,legs,gapMinutes:departure===null?null:departure-proposedEnd,gapBeforeTransfer:true,
  nextActivityId:next?.id??null,nextProtected:next?.kind==='protected',openingHoursVerified:false};
}
// Scoped listForRequest also includes the converted projection of this source.
export async function hasConversion(host){
 if(!host.readSaved)return false;
 const items=await host.trips.list(host.id);
 return items.some(item=>item.status==='projected'&&item.requestId!==host.id);
}
export function sessionTrips(host){
 const {trips}=host;
 let reviewed,dates;
 function remember(input){
  if(input?.requestId===host.id)dates={requestId:host.id,startDate:input.startDate,endDate:input.endDate};
 }
 async function savedDisplay(answer){
  // On a fresh session read the completed result once. Never run the operator.
  if(answer.view?.period&&dates?.requestId!==answer.requestId){
   try{remember((await host.result()).context?.input)}
   catch{ /* Saved content stays readable. Unverified dates remain tentative. */ }
  }
  return periodDisplay(answer,dates);
 }
 async function draft(){
  const result=await host.result();
  const {claims,context,review,response,activityMedia,travelerAnswer}=result;
  if(Object.hasOwn(result,'travelerAnswer')){
   reviewed=null;
   if(!travelerAnswer)return {requestId:host.id,revision:1,status:'original_only'};
   requireMatch(travelerAnswer.requestId===host.id&&travelerAnswer.revision===1);
   reviewed=structuredClone(travelerAnswer);
   remember(context?.input);
   const draftView=periodDisplay(travelerAnswer,context?.input);
   if(host.recoveryOnly&&await hasConversion(host))return displayed(host,{...draftView,readOnly:true});
   return displayed(host,draftView);
  }
  if(claims?.result==='needs_input'){
   reviewed=null;
   return {...projectUnverifiedReferenceDraft(claims),requestId:host.id,bookingExecuted:false};
  }
  const journey=projected(claims,context.input,review.normalizedLegEndpoints,host.mode,response,review.dateProposal);
  const decision=decisions.readiness(review,'preview');
  const allowed=decision?decision.canSaveDraft:eligible(review);
  reviewed=allowed?structuredClone(claims):null;
  const flags=decision?{decision,canSaveDraft:decision.canSaveDraft,canApprove:decision.canApprove}:{canApprove:eligible(review)};
  return {...mediaFor(activityMedia,host.id),status:'itinerary_draft',requestId:host.id,trip:{revision:1},...flags,review,journey,bookingExecuted:false};
 }
 async function model(key,includeMedia=true){
  if(host.dates||await hasConversion(host)){
   const {trip,dateContext,currentRequestId}=savedForSession(host,key);
   const answer=periodDisplay(answerModel(trip),dateContext);
   const flexible=host.dates&&currentRequestId===host.id&&(!dateContext.startDate||!dateContext.endDate);
   // The web shell keys the whole session by its original request. Only
   // project back to this namespace after verifying the actual current ID.
   const view={...answer,requestId:host.id,...(host.recoveryOnly?{readOnly:true,choices:[],activityChoices:[]}:{}),...(flexible?{dateChoice:{start:dateContext.startDate,end:dateContext.endDate}}:{})};
   return includeMedia?displayed(host,view):view;
  }
  const trip=await trips.detail(key);
  requireMatch(trip?.requestId===host.id&&trip.id===key&&Number.isSafeInteger(trip.revision));
  if(trip.status==='projected'){
   const answer=await savedDisplay(answerModel(trip));
   return includeMedia?displayed(host,answer):answer;
  }
  const {context,response,activityMedia}=await host.result();
  const decision=decisions.readiness(trip,trip.readiness);
  return {...mediaFor(activityMedia,host.id),...(decision?{decision}:{}),id:key,kind:'private_reference_trip',requestId:host.id,revision:trip.revision,journey:projected(trip.plan,context.input,trip.normalizedLegEndpoints,host.mode,response,trip.dateProposal)};
 }
 async function list(){
  // A duplicate can switch the trusted session to its canonical request after launch.
  const items=await trips.list(host.id);
  const matching=items.filter(item=>host.dates||item.requestId===host.id||(host.readSaved&&item.status==='projected'));
  return {trips:await Promise.all(matching.map(async item=>{
   const current=await model(item.id,false);
   return current.status==='projected'?answerSummary(current):summary(current);
  }))};
 }
 async function save(body){
  const result=await host.result();
  if(Object.hasOwn(result,'travelerAnswer'))return saveAnswer(host,body,reviewed,result);
  const {claims,review}=result;
  const decision=decisions.readiness(review,'preview');
  const saveMode=decision?'draft':'planning';
  requireMatch(isDeepStrictEqual(body,{saveMode,baseRevision:1,acceptTentativeActivities:true}));
  requireMatch((decision?decision.canSaveDraft:eligible(review))&&reviewed&&isDeepStrictEqual(claims,reviewed));
  const {binding}=await host.recover();
  const receipt=decision?await trips.save(binding,'draft'):await trips.save(binding);
  requireMatch(receipt.status==='saved'&&receipt.bookingExecuted===false&&receipt.trip?.id);
  return receipt;
 }
 async function promote(key,body){
  const current=await model(key,false);
  requireWritable(current);
  requireMatch(decisions.canPromote(current)&&isDeepStrictEqual(body,{baseRevision:current.revision}));
  const {binding}=await host.recover();
  const receipt=await trips.save(binding,'approve',current.revision);
  requireMatch(receipt.status==='saved'&&receipt.bookingExecuted===false&&receipt.trip?.id===key&&receipt.trip.revision===current.revision+1);
  return receipt;
 }
 async function edit(key,action,body){
  const {previewFingerprint,...fields}=body;
  requireMatch(!Object.hasOwn(fields,'tripId'));
  const command={...fields,tripId:key};
  const current=await model(key,false);
  requireWritable(current);
  requireMatch(current.revision===command.baseRevision);
  if(current.status==='projected')return changeAnswer(trips,current,action,body);
  if(action==='approve')return trips.approve(command,previewFingerprint);
  const reply=await trips.preview(command);
  const impact=impactFor(current.journey,command);
  requireMatch(reply.status==='visit_edit_preview'&&reply.bookingExecuted===false&&reply.previewFingerprint&&
   reply.previousStart===impact.previousStart&&Object.keys(command).every(k=>command[k]===reply[k]));
  return {...command,impact,previewFingerprint:reply.previewFingerprint,status:'visit_edit_preview',bookingExecuted:false};
 }
 return {draft,model,list,edit,save,promote};
}
