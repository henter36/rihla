// Adapter over the same owner-scoped operator session as V4. No local store.
import {isDeepStrictEqual} from 'node:util';
import conflicts from '../ui/travel-conflicts.cjs';
import answers from '../ui/traveler-answer.cjs';

function check(ok){
 if(!ok)throw Object.assign(new Error('Owner answer mismatch'),{status:409});
}
// Only compare dates supplied by the traveler. The stored trip summary
// already includes dates taken from the answer, so it cannot prove intent.
export function periodDisplay(model,input){
 const period=model.view?.period;
 const source=input?.requestId===model.requestId?input:null;
 const proposed=['startDate','endDate'].some(key=>period?.[key]&&period[key]!==source?.[key]);
 return proposed?{...model,proposedDates:true}:model;
}
export function answerSummary(model){
 const {id,revision,requestId,view}=model;
 const progress={done:null,total:null};
 return {id,revision,requestId,...(model.readOnly?{readOnly:true}:{}),kind:'private_reference_trip',phase:'before',...(model.proposedDates?{proposedDates:true}:{}),
  destination:view.stops.map(s=>s.city).join(' — ')||model.destination||view.days[0]?.city||'رحلتي',
  startDate:model.startDate,endDate:model.endDate,zone:view.days[0]?.zone??null,
  draftStage:'draft',travelers:null,travelerParty:null,actionCount:0,image:null,stages:{plan:progress,book:progress,link:progress,manage:progress}};
}
export function answerModel(trip){
 const {status,id,requestId,revision,view,review,choices,startDate,endDate,destination}=trip;
 check(status==='projected'&&trip.readiness==='draft'&&trip.bookingExecuted===false&&trip.canApprove===false);
 return {status,id,requestId,revision,view,review,choices,startDate,endDate,destination,activityChoices:trip.activityChoices};
}
export async function saveAnswer(host,body,reviewed,result){
 check(isDeepStrictEqual(body,{saveMode:'draft',baseRevision:1,acceptTentativeActivities:true}));
 const draft=result.travelerAnswer;
 check(draft?.requestId===host.id&&result.review?.canSaveDraft===true&&answers.canSave(draft)&&isDeepStrictEqual(reviewed,draft));
 const state=await host.recover();
 check(state.requestId===host.id&&state.status==='completed'&&state.receipt?.receiptId);
 const receipt=await host.trips.save(state.binding,'draft');
 check(receipt?.status==='saved'&&receipt.bookingExecuted===false&&receipt.trip?.id);
 return receipt;
}
export function requireWritable(current){
 if(current.readOnly===true)throw Object.assign(new Error('Read-only recovery'),{status:403});
}
export async function changeAnswer(trips,current,action,body){
 requireWritable(current);
 const {activityId,delta,baseRevision}=body;
 check(action==='approve'&&isDeepStrictEqual(body,{activityId,delta,baseRevision}));
 const choice=current.choices.find(c=>c.id===activityId&&c.delta===delta);
 check(choice&&baseRevision===current.revision);
 const command={tripId:current.id,activityId,baseRevision,proposedStart:choice.proposedStart};
 const preview=await trips.preview(command);
 check(preview.status==='visit_edit_preview'&&preview.bookingExecuted===false&&preview.previewFingerprint&&
  Object.keys(command).every(key=>preview[key]===command[key]));
 const saved=await trips.approve(command,preview.previewFingerprint);
 check(saved.status==='visit_edit_saved'&&saved.bookingExecuted===false&&saved.trip.id===current.id&&
  saved.trip.revision===baseRevision+1&&saved.activityId===activityId&&saved.proposedStart===choice.proposedStart);
 return saved;
}

// Only an owner-checked preview can label a refusal. Never forward an arbitrary exception.
const previewReasons=new WeakMap();
export function previewReason(error){
 return previewReasons.get(error)?.error;
}
export function previewFailure(error){
 return previewReasons.get(error)??{error:'REHEARSAL_REFUSED'};
}
function rejectPreview(error,kind,current){

 const code=error?.code;
 if(!['REFERENCE_EDIT_WINDOW_CONFLICT','REFERENCE_EDIT_PROTECTED','REFERENCE_EDIT_STALE','REFERENCE_EDIT_INVALID'].includes(code))throw error;
 const refusal=Object.assign(new Error('Preview rejected'),{status:409});
 const failure={error:code};
 if(code==='REFERENCE_EDIT_WINDOW_CONFLICT'&&kind==='select_travel'){
  const ids=new Set((current.view.days??[]).flatMap(day=>day.schedule.filter(e=>e.kind==='activity').map(e=>e.id)));
  const affected=conflicts.travelConflicts(error.conflicts).filter(item=>ids.has(item.id));
  if(affected.length)failure.conflicts=affected;
 }
 previewReasons.set(refusal,failure);
 throw refusal;
}

// Bind the edit to the same owner and request as the visible trip.
// The operator revalidates revision, availability, conflicts and the preview digest.
export async function optionEdit(host,model,approve,body){
 const command=approve?body.command:body;
 check(command&&['select_lodging','select_travel','remove_activity','replace_activity'].includes(command.kind));
 const current=await model(command.tripId);
 requireWritable(current);
 check(current.requestId===host.id&&current.view?.costSummary?.scope==='selected_listed_items_only');
 if(!approve){
  try{return await host.trips.preview(command)}
  catch(error){rejectPreview(error,command.kind,current)}
 }
 check(typeof body.previewFingerprint==='string'&&isDeepStrictEqual(body,{command,previewFingerprint:body.previewFingerprint}));
 return host.trips.approve(command,body.previewFingerprint);
}
