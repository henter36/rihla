// Internal M2 fixture boundary, not a public operation or live model client.
// The existing private-edit engine is the only authority for feasibility.
import {modelPlanningAvailability} from './model-planning-availability.mjs';
import {localInstant} from './research-transport.mjs';
const fail=(code,status=400)=>Object.assign(new Error(code),{code,status});
const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const locked=a=>Boolean(a.fixed||a.completed||a.bookingKey);
export function modelEditContext(trip,records,preferences,raw){
 if(!exact(raw,['baseRevision','request'])||typeof raw.request!=='string'||!raw.request.trim()||raw.request.length>2000)throw fail('MODEL_EDIT_INPUT_INVALID');
 if(raw.baseRevision!==trip.revision)throw fail('GENERATION_EDIT_STALE',409);
 const evidence=new Map(records.map(c=>[c.id,c]));
 const candidates=reviewedCandidates(trip,records);
 const days=trip.days.map(d=>({id:d.id,date:d.date,zone:d.zone,start:d.start,end:d.end,activities:d.activities.map(a=>activityContext(a,evidence))}));
 return {request:raw.request,baseRevision:trip.revision,days,candidates,availability:modelPlanningAvailability({days:trip.days,preferences}),preferences:structuredClone(preferences)};
}
function reviewedWindows(c){
 if(!c||c.status!=='tentative_review_window'||c.issues?.length||c.sourceReview?.identityReviewRequired||c.sourceReview?.conflicts?.length)return {};
 return Object.fromEntries(Object.entries(c.planningWindows??{}).filter(([date])=>c.sourceReview?.eligibleDates?.includes(date)&&!c.sourceReview?.excludedDates?.includes(date)).map(([date,w])=>[date,{start:w.start,end:w.end}]));
}
function reviewedCandidates(trip,records){
 const scheduled=new Set(trip.days.flatMap(d=>d.activities.map(a=>a.id)));
 return records.filter(c=>!scheduled.has(c.id)).map(c=>({candidateId:c.id,title:c.name,duration:c.planningVisitMinutes,windows:reviewedWindows(c)})).filter(c=>Number.isInteger(c.duration)&&c.duration>0&&Object.keys(c.windows).length>0);
}
function activityContext(a,evidence){
 const time={start:a.start,duration:a.duration};
 if(locked(a))return {...time,protected:true};
 const c=evidence.get(a.id);
 const windows=c!=null&&c.name===a.title&&c.place===a.place?reviewedWindows(c):{};
 return {...time,id:a.id,title:a.title,protected:false,windows};
}
// One targeted operation per preview. New activities may only refer to
// reviewed, unscheduled candidates already present in the owned draft.
export function modelEditOperation(trip,raw,records=[]){
 if(raw?.baseRevision!==trip.revision)throw fail('GENERATION_EDIT_STALE',409);
 if(raw.kind==='needs_input'&&exact(raw,['kind','baseRevision']))return null;
 if(raw.kind==='complete-day')return completionOperation(trip,raw,records);
 if(raw.kind==='discover-addition')return discoveryOperation(trip,raw);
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

function completionOperation(trip,raw,records){
 if(!exact(raw,['kind','baseRevision','dayId','candidateId'])||typeof raw.dayId!=='string'||typeof raw.candidateId!=='string')throw fail('MODEL_EDIT_OPERATION_INVALID');
 const day=trip.days.find(d=>d.id===raw.dayId);
 const candidate=reviewedCandidates(trip,records).find(c=>c.candidateId===raw.candidateId);
 if(!day||!candidate||!Object.hasOwn(candidate.windows,day.date))throw fail('EDIT_COMPLETION_UNAVAILABLE',409);
 return {kind:'complete-day',baseRevision:raw.baseRevision,dayId:day.id,candidateId:candidate.candidateId};
}

function discoveryOperation(trip,raw){
 if(!exact(raw,['kind','baseRevision','dayId','gapStart','searchGoal'])||!trip.days.some(d=>d.id===raw.dayId)||!Number.isInteger(raw.gapStart)||typeof raw.searchGoal!=='string'||!raw.searchGoal.trim()||raw.searchGoal.length>200||/[\x00-\x1f\x7f]/.test(raw.searchGoal))throw fail('MODEL_EDIT_OPERATION_INVALID');
 return {kind:raw.kind,baseRevision:raw.baseRevision,dayId:raw.dayId,gapStart:raw.gapStart,searchGoal:raw.searchGoal.trim()};
}
// Fixture-only target. Never send this goal to a live provider without a
// separately approved privacy/consumption policy; model text can be private.
export function modelEditSearchTarget(trip,preferences,discoveryInput,operation,now){
 const day=trip.days.find(d=>d.id===operation.dayId);
 if(!day||day.activeResume||day.activities.some(a=>a.completed)||Date.parse(localInstant(day.date,day.start,day.zone))<=now)return null;
 const {intervals}=modelPlanningAvailability({days:[day],preferences})[0];
 const gap=intervals.find(x=>x.start===operation.gapStart);
 if(!gap)return null;
 const hhmm=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
 return {input:{destination:discoveryInput.destination,startDate:day.date,endDate:day.date,preferences:discoveryInput.preferences,activityPreferences:discoveryInput.activityPreferences,planning:{basePlace:'مركز الوجهة',zone:day.zone,mode:day.mode,start:day.start,end:day.end}},gap:{date:day.date,earliest:hhmm(gap.start),latest:hhmm(gap.end),availableMinutes:gap.end-gap.start,preferredVisitMinutes:gap.end-gap.start,publicAnchors:[],searchGoal:operation.searchGoal}};
}
