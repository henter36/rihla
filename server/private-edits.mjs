// Explicit private edits. A preview never writes a trip or calls a provider.
import {randomUUID} from 'node:crypto';
import {validateCoreTrip,projectTrip} from './trip-model.mjs';
import {localInstant} from './research-transport.mjs';
import {activityPolicy} from './research-activity-preferences.mjs';
import {assess} from '../core/dist/engine.js';
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const str=(s,n=500)=>typeof s==='string'&&s.trim().length>0&&s.length<=n&&!/[\x00-\x1f\x7f]/.test(s);
const int=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const locked=a=>!!(a.fixed||a.completed||a.bookingKey);
const minute=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x)?Number(x.slice(0,2))*60+Number(x.slice(3)):null;
const norm=s=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const manual=a=>a.provenance==='user_added';
function future(d,now){if(d.activities.some(a=>a.completed)||d.end>1439||Date.parse(localInstant(d.date,d.start,d.zone))<=now)throw fail('EDIT_ACTIVE_DAY_REQUIRED',409)}
function bounds(d,a){return a.start>=Math.max(d.start,a.earliest??d.start)&&a.start+a.duration<=Math.min(d.end,a.latest??d.end)}
function sorted(d){d.activities.sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id))}
function slots(d,a,gap){
 const lo=Math.max(d.start,a.earliest??d.start),hi=Math.min(d.end,a.latest??d.end),out=[];
 let cursor=lo;
 for(const b of d.activities){
  const end=Math.min(hi,b.start-gap);
  if(cursor+a.duration<=end)out.push({start:cursor,latestStart:end-a.duration});
  cursor=Math.max(cursor,b.start+b.duration+gap);
 }
 if(cursor+a.duration<=hi)out.push({start:cursor,latestStart:hi-a.duration});
 return out;
}
export function previewPrivateEdit(trip,raw,{now=Date.now(),records=[],preferences=null}={}){
 validateCoreTrip(trip);
 if(!obj(raw)||raw.baseRevision!==trip.revision)throw fail('EDIT_REVISION_CONFLICT',409);
 if(!['add','move','remove'].includes(raw.kind))throw fail('EDIT_KIND_INVALID');
 const keys=raw.kind==='add'?['kind','baseRevision','dayId','title','place','duration','start','earliest','latest']:raw.kind==='move'?['kind','baseRevision','activityId','dayId','start']:['kind','baseRevision','activityId'];
 if(!only(raw,keys))throw fail('EDIT_INPUT_INVALID');
 const next=structuredClone(trip);next.routes=[];
 const affected=new Set(),changes=[],issues=[];
 let a,d,source,old;
 if(raw.kind!=='add'){
  source=next.days.find(x=>x.activities.some(v=>v.id===raw.activityId));
  if(!source)throw fail('EDIT_ACTIVITY_NOT_FOUND',404);
  future(source,now);old=source.activities.find(v=>v.id===raw.activityId);
  if(locked(old))throw fail('EDIT_PROTECTED_ACTIVITY',409);
  a=structuredClone(old);source.activities=source.activities.filter(v=>v.id!==a.id);affected.add(source.id);
 }
 if(raw.kind!=='remove'){
  d=next.days.find(x=>x.id===raw.dayId);
  if(!d)throw fail('EDIT_DAY_NOT_FOUND',404);future(d,now);affected.add(d.id);
  if(raw.kind==='add'){
   if(!str(raw.title,200)||raw.place!=null&&!str(raw.place,300)||raw.duration!=null&&!int(raw.duration,1,720))throw fail('EDIT_ACTIVITY_INVALID');
   const missing=[...(!raw.place?['PLACE_REQUIRED']:[]),...(raw.duration==null?['DURATION_REQUIRED']:[])];
   if(missing.length)return {status:'edit_needs_input',missing,privateCandidate:{title:raw.title,place:raw.place??null,duration:raw.duration??null,dayId:d.id,provenance:'user_added'},canApprove:false,routeRequests:0,saved:false};
   if(raw.earliest!=null&&!int(raw.earliest,0,1439)||raw.latest!=null&&!int(raw.latest,1,1440)||raw.start!=null&&!int(raw.start,0,1439))throw fail('EDIT_TIME_INVALID');
   a={id:'manual-'+randomUUID(),title:raw.title,place:raw.place,duration:raw.duration,earliest:raw.earliest??d.start,latest:raw.latest??d.end,provenance:'user_added'};
  }else if(source.id!==d.id){
   // A saved research visit does not carry reusable date-specific source
   // rights. Cross-date moves require actual matching evidence in a draft.
   if(manual(a)){a.earliest=d.start;a.latest=d.end}
   else{
    const c=records.find(x=>x.id===a.id&&x.name===a.title&&x.place===a.place),w=c?.planningWindows?.[d.date],lo=minute(w?.start),hi=minute(w?.end);
    if(c?.status!=='tentative_review_window'||c.issues?.length||c.sourceReview?.identityReviewRequired||c.sourceReview?.conflicts?.length||!c.sourceReview?.eligibleDates?.includes(d.date)||c.sourceReview?.excludedDates?.includes(d.date)||lo===null||hi===null||hi<=lo)throw fail('EDIT_DATE_EVIDENCE_REQUIRED',409);
    a.earliest=lo;a.latest=hi;
   }
  }
  if(d.activities.length>=40)throw fail('EDIT_DAY_CAPACITY',409);
  if(next.days.some(day=>day.activities.some(x=>norm(x.title)===norm(a.title)&&norm(x.place)===norm(a.place))))throw fail('EDIT_DUPLICATE_ACTIVITY',409);
  sorted(d);
  const gap=Math.max(0,preferences?.minGapMinutes??0),alternatives=slots(d,a,gap);
  if(raw.start!=null&&!int(raw.start,0,1439))throw fail('EDIT_TIME_INVALID');
  a.start=raw.start??alternatives[0]?.start??Math.max(d.start,a.earliest??d.start);
  if(!alternatives.some(s=>a.start>=s.start&&a.start<=s.latestStart)||!bounds(d,a)){
   return {status:'edit_conflict',canApprove:false,routeRequests:0,saved:false,issues:[{day:d.id,code:'EDIT_SLOT_CONFLICT',blocking:true,message:'لا تتسع الزيارة في الوقت المحدد دون المساس بموعد قائم أو نافذة النشاط'}],alternativeSlots:alternatives.slice(0,6),proposedActivity:a};
  }
  d.activities.push(a);sorted(d);
  changes.push({kind:raw.kind,activityId:a.id,from:old?{dayId:source.id,start:old.start}:null,to:{dayId:d.id,start:a.start,duration:a.duration},provenance:manual(a)?'user_added':'existing_activity'});
 }else changes.push({kind:'remove',activityId:a.id,from:{dayId:source.id,start:a.start},to:null});
 if(preferences){
  const cards=next.days.flatMap(day=>day.activities.map(x=>({id:x.id,name:x.title,place:x.place,durationMinutes:x.duration})));
  const policy=activityPolicy(cards,preferences);
  for(const day of next.days.filter(x=>affected.has(x.id))){
   const n=day.activities.length,duration=day.activities.reduce((s,x)=>s+x.duration,0);
   if(preferences.maxDailyActivities!=null&&n>preferences.maxDailyActivities||preferences.maxDailyVisitMinutes!=null&&duration>preferences.maxDailyVisitMinutes)issues.push({day:day.id,code:'EDIT_DAILY_LIMIT',blocking:true,message:'يتجاوز التعديل حدود اليوم المحددة'});
   for(const x of day.activities.filter(x=>!locked(x))){
    const dec=policy?.decisions.get(x.id);
    if(dec&&!dec.eligible)issues.push({day:day.id,activityId:x.id,code:dec.reasons[0],blocking:true,message:'لا تتوفر أدلة كافية لتطبيق قيد النشاط'});
   }
   if(preferences.dailyAdmissionBudget&&day.activities.length)issues.push({day:day.id,code:'EDIT_ADMISSION_BUDGET_RECHECK',blocking:true,message:'لا تتوفر تقديرات حديثة موثقة لميزانية جميع الأنشطة'});
  }
 }
 issues.push(...assess(next).filter(i=>i.code!=='ROUTE_UNVERIFIED'));
 // Older same-label approve must not bypass the route gate for a new edit.
 const proposal={baseRevision:trip.revision,next,issues,affected:[...affected],requiresRouteReview:true};
 const model=projectTrip(next,{research:records.length>0,evidenceRecords:records});
 return {status:issues.some(i=>i.blocking)?'edit_conflict':'edit_preview',proposal,model,changes,affectedDays:[...affected],issues,routeRequests:0,canApprove:false,saved:false,routeReviewRequired:true,note:'تغيير مقترح فقط. أوقات التنقل والتوفر غير مؤكدة؛ يلزم مراجعة الانتقالات واعتماد صريح. لا حذف أو تعديل لموعد محمي.'};
}
