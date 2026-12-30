// Only called against the disposable replay copy. Never infer a time for an untimed visit.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {copy} from '../ui/answer-copy.cjs';
import {activityPlan} from '../ui/answer-activities.cjs';

function* plans(trip){
 const choices=trip.activityChoices??[];
 for(const choice of choices){
  for(const id of choice.optionIds)yield activityPlan(trip,choice.activityId,id);
 }
 for(const choice of choices){
  if(choice.canRemove)yield activityPlan(trip,choice.activityId);
 }
}
export function structuralTarget(trip,trips){
 for(const plan of plans(trip)){
  const {command,previous,replacement}=plan;
  const index=trip.view.days.findIndex(day=>day.schedule.includes(previous));
  const day=trip.view.days[index];
  const slot=day.schedule.indexOf(previous);
  if(replacement){
   const same=day.optionalIdeas.filter(o=>o.kind==='activity'&&copy(o.title).text===copy(replacement.title).text);
   if(same.length!==1)continue;
  }
  try{
   const preview=trips.previewEdit(command);
   assert.equal(preview.bookingExecuted,false);
   assert.deepEqual(preview.previousEntry,previous);
   assert.deepEqual(preview.replacementEntry,replacement);
   return {...plan,index,slot,preview};
  }catch(error){
   if(error.code!=='REFERENCE_EDIT_WINDOW_CONFLICT')throw error;
  }
 }
}
export function allowedWrite(path,request,target){
 if(path==='/general/trips/edit-preview'&&target?.command){
  return isDeepStrictEqual(request.postDataJSON(),target.command)?'preview':null;
 }
 if(path==='/general/trips/edit-approve'&&target?.command){
  const expected={command:target.command,previewFingerprint:target.preview.previewFingerprint};
  return isDeepStrictEqual(request.postDataJSON(),expected)?target.command.kind:null;
 }
 if(/^\/itineraries\/[^/]+\/approve$/.test(path))return 'save';
 if(/^\/trips\/[^/]+\/reference-visit-edit\/approve$/.test(path))return 'edit';
 return null;
}
export async function changeActivity(ui,target){
 const card=ui.program.getByTestId('schedule-entry').nth(target.slot);
 const title=copy(target.previous.title).text;
 await ui.click('تعديل '+title,card);
 if(target.replacement){
  await ui.click('استبدل '+title,card);
  await ui.click('عاين '+copy(target.replacement.title).text,card);
 }else await ui.click('احذف '+title,card);
 const review=card.getByTestId('activity-review');
 await review.waitFor();
 await ui.shot('activity-preview');
 await ui.click(target.replacement?'اعتمد الاستبدال':'تأكيد حذف الزيارة',review);
 await review.waitFor({state:'detached'});
}
export function verifyActivity(before,after,original,target){
 const {index,slot,replacement,preview}=target;
 assert.equal(after.revision,before.revision+1);
 assert.deepEqual(after.review,preview.review);
 assert.ok(after.review.conflicts.every(item=>before.review.conflicts.some(old=>isDeepStrictEqual(old,item))));
 const expected=structuredClone(before.view),actual=structuredClone(after.view);
 const day=expected.days[index];
 const adjacent=new Set([day.schedule[slot-1],day.schedule[slot+1]].filter(e=>e?.kind==='transport').map(e=>e.id));
 if(replacement)day.schedule[slot]=replacement;
 else day.schedule.splice(slot,1);
 const used=new Set(day.schedule.map(e=>e.replacementOptionId));
 day.optionalIdeas=original.days.find(d=>d.id===day.id).optionalIdeas.filter(idea=>!used.has(idea.id));
 expected.costSummary=preview.costSummary;
 // Only transport links adjacent to the changed slot can be recalculated.
 for(const d of [day,actual.days[index]]){
  for(const entry of d.schedule)if(adjacent.has(entry.id))delete entry.links;
 }
 assert.deepEqual(actual,expected);
}
