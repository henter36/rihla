// Internal M2 fixture boundary, not a public operation or live model client.
// The existing private-edit engine is the only authority for feasibility.
const fail=(code,status=400)=>Object.assign(new Error(code),{code,status});
const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const locked=a=>Boolean(a.fixed||a.completed||a.bookingKey);
export function modelEditContext(trip,records,preferences,raw){
 if(!exact(raw,['baseRevision','request'])||typeof raw.request!=='string'||!raw.request.trim()||raw.request.length>2000)throw fail('MODEL_EDIT_INPUT_INVALID');
 if(raw.baseRevision!==trip.revision)throw fail('GENERATION_EDIT_STALE',409);
 const evidence=new Map(records.map(c=>[c.id,c]));
 const days=trip.days.map(d=>({id:d.id,date:d.date,zone:d.zone,start:d.start,end:d.end,activities:d.activities.map(a=>activityContext(a,evidence))}));
 return {request:raw.request,baseRevision:trip.revision,days,preferences:structuredClone(preferences)};
}
function activityContext(a,evidence){
 const time={start:a.start,duration:a.duration};
 if(locked(a))return {...time,protected:true};
 const c=evidence.get(a.id);
 const matches=c!=null&&c.name===a.title&&c.place===a.place&&c.status==='tentative_review_window'&&!c.issues?.length&&!c.sourceReview?.identityReviewRequired&&!c.sourceReview?.conflicts?.length;
 const windows=matches?Object.fromEntries(Object.entries(c.planningWindows??{}).filter(([date])=>c.sourceReview?.eligibleDates?.includes(date)&&!c.sourceReview?.excludedDates?.includes(date)).map(([date,w])=>[date,{start:w.start,end:w.end}])):{};
 return {...time,id:a.id,title:a.title,protected:false,windows};
}
// One targeted operation per preview. New activities require evidence or a
// separate explicit user-supplied activity flow; the model cannot create them.
export function modelEditOperation(trip,raw){
 if(raw?.baseRevision!==trip.revision)throw fail('GENERATION_EDIT_STALE',409);
 if(raw.kind==='needs_input'&&exact(raw,['kind','baseRevision']))return null;
 const move=raw.kind==='move';
 if(!move&&raw.kind!=='remove')throw fail('MODEL_EDIT_OPERATION_INVALID');
 const keys=move?['kind','baseRevision','activityId','dayId','start']:['kind','baseRevision','activityId'];
 if(!exact(raw,keys)||typeof raw.activityId!=='string')throw fail('MODEL_EDIT_OPERATION_INVALID');
 const activity=trip.days.flatMap(d=>d.activities).find(a=>a.id===raw.activityId);
 if(!activity)throw fail('EDIT_ACTIVITY_NOT_FOUND',404);
 if(locked(activity))throw fail('EDIT_PROTECTED_ACTIVITY',409);
 if(!move)return {kind:'remove',baseRevision:raw.baseRevision,activityId:raw.activityId};
 if(!trip.days.some(d=>d.id===raw.dayId)||!Number.isInteger(raw.start)||raw.start<0||raw.start>1439)throw fail('MODEL_EDIT_OPERATION_INVALID');
 return {kind:'move',baseRevision:raw.baseRevision,activityId:raw.activityId,dayId:raw.dayId,start:raw.start};
}
