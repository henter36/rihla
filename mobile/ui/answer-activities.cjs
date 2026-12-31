// A preview is valid only for the displayed revision and an offered same-day choice.
function check(ok){if(!ok)throw new Error('Unverified activity edit')}
function activityPlan(model,activityId,optionId){
 const choice=model.activityChoices?.find(item=>item.activityId===activityId);
 const day=model.view.days.find(d=>d.schedule.some(e=>e.id===activityId));
 const previous=day?.schedule.find(e=>e.id===activityId);
 check(choice&&previous?.kind==='activity');
 const base={tripId:model.id,baseRevision:model.revision,activityId};
 if(optionId===undefined){
  check(choice.canRemove===true);
  return {command:{...base,kind:'remove_activity'},previous,replacement:null};
 }
 const idea=day.optionalIdeas.find(o=>o.id===optionId&&o.kind==='activity');
 check(idea&&choice.optionIds.includes(optionId));
 return {command:{...base,kind:'replace_activity',optionId},previous,
  replacement:{...idea,id:activityId,replacementOptionId:optionId}};
}
// Transport links can change with adjacency. The operator must not retime
// other entries or drop a protected appointment as a side effect.
function schedule(days,id,replacement){
 return days.map(day=>({id:day.id,entries:day.schedule.flatMap(entry=>{
  if(entry.id===id)return replacement?[replacement]:[];
  if(entry.kind!=='transport')return [entry];
  const copy={...entry};
  delete copy.links;
  return [copy];
 })}));
}
function activityApi(post,read,equal,verify=checkRead=>checkRead()){
 async function preview(model,id,optionId){
  const {command,previous,replacement}=activityPlan(model,id,optionId);
  const result=await post('/general/trips/edit-preview',command);
  check(result.status==='activity_edit_preview'&&result.bookingExecuted===false&&result.previewFingerprint&&
   Object.keys(command).every(k=>result[k]===command[k])&&equal(result.previousEntry,previous)&&
   equal(result.replacementEntry,replacement)&&result.costSummary?.scope==='selected_listed_items_only');
  return {command,result,expected:schedule(model.view.days,id,replacement)};
 }
 async function approve(pending){
  const {command,result}=pending;
  try{
   await post('/general/trips/edit-approve',{command,previewFingerprint:result.previewFingerprint});
  }catch(error){if(!error.unverifiedReceipt)throw error}
  return verify(()=>verifySaved(pending));
 }
 async function verifySaved({command,result,expected}){
  const saved=await read({id:command.tripId,revision:command.baseRevision+1});
  check(equal(schedule(saved.view.days),expected)&&equal(saved.review,result.review)&&
   equal(saved.view.costSummary,result.costSummary));
  if(command.optionId)check(!saved.view.days.some(day=>day.optionalIdeas.some(o=>o.id===command.optionId)));
  return saved;
 }
 return {preview,approve};
}
// A replacement keeps the previous slot ID, but its warnings refer to a new visit.
function newWarnings(previous,next,activityId){
 const added=next.filter(item=>item.id===activityId||!previous.some(old=>old.code===item.code&&old.id===item.id));
 return added.filter(item=>item.code!=='ENTRY_TIMING_UNRESOLVED'||
  !added.some(other=>other.id===item.id&&other.code==='ACTIVITY_REPLACEMENT_TIME_REVIEW'));
}
function costChanged(before,after){
 if(!before||!after)return before!==after;
 const values=s=>[s.scope,s.totals,[...new Set(s.missing.map(m=>m.reason))].sort((a,b)=>a.localeCompare(b)),s.notIncluded];
 return JSON.stringify(values(before))!==JSON.stringify(values(after));
}
module.exports={activityApi,activityPlan,newWarnings,costChanged};
