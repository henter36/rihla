// Choose an option already present in the archived answer. The selection is
// an overlay, not a mutation of the model's recommendation or timetable.
import {projectTravelerAnswer} from './reference-traveler-answer-projection.mjs';
import {fail,jsonHash,uuid} from './reference-general-rehearsal-record.mjs';
import {wholeVisitEditCommand} from './reference-whole-visit-edit.mjs';
import {isActivityEdit,activityEditCommand} from './reference-traveler-activity-edit.mjs';
const kinds=new Set(['select_travel','select_lodging']);
const nonempty=v=>typeof v==='string'&&Boolean(v.trim());
export const isOptionEdit=value=>kinds.has(value?.kind);
export function isOptionEditRecord(edit,index){
 const keys=['baseRevision','kind','targetId','optionId','previewFingerprint'];
 return isOptionEdit(edit)&&Object.keys(edit).length===keys.length&&keys.every(k=>Object.hasOwn(edit,k))&&
  edit.baseRevision===index+2&&nonempty(edit.targetId)&&nonempty(edit.optionId)&&
  typeof edit.previewFingerprint==='string'&&/^[a-f0-9]{64}$/.test(edit.previewFingerprint);
}
export function travelerAnswerEditCommand(value){
 if(isActivityEdit(value))return activityEditCommand(value);
 if(!isOptionEdit(value))return wholeVisitEditCommand(value);
 const keys=['tripId','baseRevision','kind','targetId','optionId'];
 if(Object.keys(value).length!==keys.length||!keys.every(k=>Object.hasOwn(value,k))||!uuid(value.tripId)||
  !Number.isSafeInteger(value.baseRevision)||value.baseRevision<2||!Number.isSafeInteger(value.baseRevision+1)||
  !nonempty(value.targetId)||!nonempty(value.optionId))throw fail('REFERENCE_EDIT_INVALID');
 return Object.fromEntries(keys.map(k=>[k,value[k]]));
}
export function deriveTravelerOptionEdit(projected,context,command){
 const view=projected.view,travel=command.kind==='select_travel';
 const targets=travel?[view.outbound,...view.intercity,view.return]:view.lodging;
 const target=targets.find(item=>item?.id===command.targetId);
 const options=target?(travel?[target.recommended,...target.alternatives]:target.options):[];
 if(!target||target.selectedOptionId===command.optionId||!options.some(o=>o?.id===command.optionId))throw fail('REFERENCE_EDIT_INVALID');
 const changed=projectTravelerAnswer(projected.original,context,{...projected.selections,[target.id]:command.optionId},projected.activityChanges);
 const existing=new Set(projected.review.conflicts.map(f=>jsonHash(f)));
 const added=changed.review.conflicts.filter(f=>!existing.has(jsonHash(f)));
 // Findings hold a fixed code and a slot/appointment ID only. They let the
 // owner's screen name the affected visit without a title in the error.
 if(added.length)throw Object.assign(fail('REFERENCE_EDIT_WINDOW_CONFLICT'),{conflicts:added.map(({code,id})=>({code,id}))});
 return {changed,previousOptionId:target.selectedOptionId};
}
