// Bounded first-stage insertion, not the OR-Tools reoptimization solver.
// No provider calls, no route estimates stored, no trip mutation.
import {randomUUID,createHash} from 'node:crypto';
import {assess} from '../core/dist/engine.js';
import {validateCoreTrip} from './trip-model.mjs';
import {localInstant} from './research-transport.mjs';
import {ROUTE_REVIEW_LIMITS} from './route-review.mjs';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';
import {matrixInsertionPlans} from './placement-matrix.mjs';
export const PLACEMENT_LIMITS=Object.freeze({ttlMs:10*60000,maxCached:100,maxOptions:3,maxStops:25});
const fail=(status,message)=>Object.assign(Error(message),{status});
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const str=(x,max=500)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const int=(x,lo,hi)=>Number.isSafeInteger(x)&&x>=lo&&x<=hi;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const norm=x=>x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const fingerprint=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const locked=a=>a.fixed||a.completed||a.bookingKey;
const structure=t=>assess({...t,routes:[]}).filter(i=>i.blocking&&i.code!=='ROUTE_UNVERIFIED');
const reason=(code,text)=>({code,text});
function validateInput(trip,input){
 if(!only(input,['baseRevision','candidate'])||!int(input.baseRevision,1,Number.MAX_SAFE_INTEGER)){
  throw fail(400,'طلب إضافة النشاط غير صالح');
 }
 if(input.baseRevision!==trip.revision){
  throw fail(409,'نسخة الرحلة قديمة');
 }
 const c=input.candidate;
 if(!only(c,['candidateId','title','place','duration','openingWindows'])||!str(c.title)||!str(c.place)||!int(c.duration,1,1440)||c.candidateId!=null&&!str(c.candidateId,2000)){
  throw fail(400,'بيانات النشاط غير صالحة');
 }
 const windows=c.openingWindows??[];
 if(!Array.isArray(windows)||windows.length>180||windows.some(w=>!only(w,['date','start','end'])||!date(w.date)||!int(w.start,0,1439)||!int(w.end,w.start+1,1440))){
  throw fail(400,'نوافذ الزيارة غير صالحة');
 }
 return {...c,title:c.title.trim(),place:c.place.trim(),openingWindows:windows};
}
function empty(trip,code,text){
 return {tripId:trip.id,baseRevision:trip.revision,options:[],infeasible:reason(code,text),fallback:{kind:'wishlist',saved:false}};
}
function futureDay(d,now){
 if(d.activeResume||d.activities.some(a=>a.completed)||d.end>=1440){return false}
 try{
  return Date.parse(localInstant(d.date,d.start,d.zone))>now;
 }catch{return false}
}
function alreadyScheduled(trip,c){
 return trip.days.some(d=>[...d.activities,...(d.skippedActivities??[]).map(s=>s.activity)].some(a=>a.id===c.candidateId||(norm(a.title)===norm(c.title)&&norm(a.place)===norm(c.place))));
}
function candidateSlots(day,c){
 const reserve=GENERATION_LIMITS.transferReserveMinutes,gap=reserve+GENERATION_LIMITS.restMinutes;
 const slots=[];
 for(const w of c.openingWindows.filter(w=>w.date===day.date)){
  const earliest=Math.max(w.start,day.start+reserve),latest=Math.min(w.end,day.end-reserve);
  let cursor=earliest;
  function add(end){
   const limit=Math.min(latest,end)-c.duration;
   if(cursor<=limit){
    slots.push({start:cursor,earliest,latest,slack:limit-cursor});
   }
  }
  for(const a of [...day.activities].sort((a,b)=>a.start-b.start)){
   add(a.start-gap);
   cursor=Math.max(cursor,a.start+a.duration+gap);
  }
  add(latest);
 }
 const unique=new Map();
 for(const slot of slots){
  const old=unique.get(slot.start);
  if(!old||old.slack<slot.slack){unique.set(slot.start,slot)}
 }
 return [...unique.values()];
}
export function placementImpact(current,next,dayId,{walkDeltaKm=null}={}){
 const before=current.days.find(d=>d.id===dayId),after=next.days.find(d=>d.id===dayId);
 if(!before||!after){throw fail(409,'يوم الاقتراح غير صالح')}
 const lookup=new Map(after.activities.map(a=>[a.id,a]));
 const moved=[],removed=[];
 for(const a of before.activities){
  const n=lookup.get(a.id);
  if(locked(a)&&(!n||JSON.stringify(a)!==JSON.stringify(n))){
   throw fail(409,'لا يمكن تعديل عنصر محمي');
  }
  if(!n){removed.push({activityId:a.id,title:a.title})}
  else if(a.start!==n.start){moved.push({activityId:a.id,title:a.title,fromStart:a.start,toStart:n.start})}
 }
 return {moved,removed,walkDeltaKm,feasibilityDelta:null};
}
function buildProposal(trip,day,c,slot,activityId){
 const next=structuredClone(trip),d=next.days.find(x=>x.id===day.id);
 d.activities.push({id:activityId,title:c.title,place:c.place,start:slot.start,duration:c.duration,earliest:slot.earliest,latest:slot.latest,fixed:false,provenance:'user_added'});
 d.activities.sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id));
 next.routes=[];
 validateCoreTrip(next);
 if(structure(next).length){return null}
 return {baseRevision:trip.revision,next,issues:[],affected:[day.id],requiresRouteReview:true};
}
function matrixEntries(trip,c,matrix,activityId,{now,newId,walkBudgetKm}){
 const result=matrixInsertionPlans(trip,c,matrix,{now,walkBudgetKm});
 if(result.status!=='ready'){
  return {response:empty(trip,'ROUTE_MATRIX_INVALID','مصفوفة التنقل غير حديثة أو غير مطابقة للرحلة؛ اطلب مراجعة جديدة.'),entries:[]};
 }
 const entries=[],distinct=new Set();
 const first=result.plans.filter(p=>{
  if(distinct.has(p.dayId)){return false}
  distinct.add(p.dayId);return true;
 });
 const initial=new Set(first);
 for(const p of [...first,...result.plans.filter(p=>!initial.has(p))]){
  const day=trip.days.find(d=>d.id===p.dayId),next=structuredClone(trip),d=next.days.find(x=>x.id===p.dayId);
  for(const m of p.moves){
   const a=d.activities.find(x=>x.id===m.id);
   if(!a||locked(a)){throw fail(409,'لا يمكن نقل نشاط محمي')}
   a.start=m.start;
  }
  d.activities.push({id:activityId,title:c.title,place:c.place,start:p.start,duration:c.duration,earliest:p.earliest,latest:p.latest,fixed:false,provenance:'user_added'});
  d.activities.sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id));
  next.routes=[];
  validateCoreTrip(next);
  if(structure(next).length){continue}
  const proposal={baseRevision:trip.revision,next,issues:[],affected:[day.id],requiresRouteReview:true};
  const option={optionId:newId(),rank:entries.length+1,dayId:day.id,start:p.start,end:p.start+c.duration,impact:placementImpact(trip,next,day.id,{walkDeltaKm:p.walkDeltaKm}),reasons:[reason('USER_WINDOW_UNVERIFIED','نافذة النشاط مقدمة في الطلب ولا تثبت تشغيله.'),reason('MATRIX_ESTIMATE','مقارنة مسارات مشي مقدرة وحدود زمنية؛ ليست ضمانًا للوصول أو قياسًا للمشي داخل المواقع.'),reason('KEEP_PROTECTED','يحافظ على جميع الزيارات والحجوزات، ولا ينقل نشاطًا بلا نافذة زمنية صريحة.'),reason('ROUTE_REVIEW_REQUIRED','تلزم مراجعة المسارات والاعتماد قبل حفظ الجدول.')]};
  if(result.skippedDays.length){
   option.reasons.push(reason('MATRIX_PARTIAL_COVERAGE','بعض الأيام غير مقاسة؛ الخيارات ليست مقارنة شاملة لجميع الأيام.'));
  }
  entries.push({option,proposal,expiresAt:result.expiresAt});
  if(entries.length===PLACEMENT_LIMITS.maxOptions){break}
 }
 if(!entries.length){
  return {response:empty(trip,'NO_MEASURED_SLOT','لا يوجد خيار ضمن الأيام المقاسة والقيود الحالية؛ الأيام غير المقاسة لا تعني الاستحالة.'),entries};
 }
 return {response:{tripId:trip.id,baseRevision:trip.revision,options:entries.map(e=>e.option),infeasible:null},entries};
}
export function placementCandidates(trip,input,{now=Date.now(),newId=randomUUID,readMatrix,walkBudgetKm=null}={}){
 const c=validateInput(trip,input);
 if(alreadyScheduled(trip,c)){return {response:empty(trip,'DUPLICATE_ACTIVITY','النشاط موجود في البرنامج أو في سجل الأنشطة المستبعدة؛ راجعه قبل إضافة نسخة أخرى.'),entries:[]}}
 if(!c.openingWindows.length){return {response:empty(trip,'OPENING_WINDOWS_UNKNOWN','لم تتوفر نافذة زيارة بتاريخ محدد؛ أضفها بعد التحقق من المصدر، أو احتفظ بالنشاط ضمن الرغبات.'),entries:[]}}
 if(!trip.days.length||trip.days.some(d=>!futureDay(d,now))){return {response:empty(trip,'ACTIVE_OR_PAST_TRIP','مراجعة المسارات الحالية تقبل الرحلات المستقبلية فقط؛ اليوم الجاري يحتاج مسار إعادة التخطيط الحالي.'),entries:[]}}
 if(structure(trip).length){return {response:empty(trip,'EXISTING_CONFLICT','يوجد تعارض قائم في البرنامج؛ عالجه قبل إضافة نشاط.'),entries:[]}}
 const stops=trip.days.reduce((n,d)=>n+d.activities.length,0)+1;
 if(stops>PLACEMENT_LIMITS.maxStops||stops+trip.days.length>ROUTE_REVIEW_LIMITS.transitions){
  return {response:empty(trip,'PLACEMENT_CAPACITY','تجاوز البرنامج حد المعاينة الآمنة؛ قسّم نطاق المراجعة أولًا.'),entries:[]};
 }
 const activityId='added:'+newId();
 // A trusted, synchronous reader of one request-local matrix. Never invoke a
 // provider here or accept matrix rows in the traveler's request.
 const matrix=readMatrix?.(trip,c);
 if(matrix!==null&&matrix!==undefined){return matrixEntries(trip,c,matrix,activityId,{now,newId,walkBudgetKm})}
 const all=trip.days.flatMap(d=>candidateSlots(d,c).map(slot=>({day:d,slot})));
 all.sort((a,b)=>b.slot.slack-a.slot.slack||a.day.activities.length-b.day.activities.length||a.day.date.localeCompare(b.day.date)||a.slot.start-b.slot.start);
 // Prefer distinct days first, then distinct time slots. No deletion/reorder.
 const days=new Set(),ordered=[];
 for(const item of all){
  if(!days.has(item.day.id)){ordered.push(item);days.add(item.day.id)}
 }
 const first=new Set(ordered);
 ordered.push(...all.filter(x=>!first.has(x)));
 const entries=[];
 for(const {day,slot} of ordered){
  const proposal=buildProposal(trip,day,c,slot,activityId);
  if(!proposal){continue}
  const option={optionId:newId(),rank:entries.length+1,dayId:day.id,start:slot.start,end:slot.start+c.duration,impact:placementImpact(trip,proposal.next,day.id),reasons:[reason('USER_WINDOW_UNVERIFIED','النافذة مقدمة في الطلب، وليست إثبات تشغيل من المنظم.'),reason('KEEP_EXISTING','يحافظ على جميع الزيارات والحجوزات الحالية.'),reason('ROUTE_REVIEW_REQUIRED','الانتقال والجهد غير مقاسين؛ الاحتياط الزمني افتراض تخطيطي وتلزم مراجعة المسارات.')]};
  entries.push({option,proposal});
  if(entries.length===PLACEMENT_LIMITS.maxOptions){break}
 }
 if(!entries.length){return {response:empty(trip,'NO_SLOT_WITH_RESERVE','لا توجد فجوة تكفي مدة النشاط والاحتياط الزمني داخل النوافذ المقدمة دون تغيير البرنامج.'),entries}}
 return {response:{tripId:trip.id,baseRevision:trip.revision,options:entries.map(e=>e.option),infeasible:null},entries};
}
export function createPlacementOptions({clock=Date.now,readMatrix}={}){
 const refs=new Map();
 function prune(now){
  for(const [id,r] of refs){
   if(r.expiresAt<=now){refs.delete(id)}
  }
 }
 return {
  list(trip,input,{walkBudgetKm=null,preferenceRevision=null}={}){
   const now=clock();prune(now);
   const {response,entries}=placementCandidates(trip,input,{now,readMatrix,walkBudgetKm});
   if(refs.size+entries.length>PLACEMENT_LIMITS.maxCached){throw fail(429,'تجاوز حد المعاينات المؤقتة؛ أعد المحاولة لاحقًا')}
   for(const e of entries){refs.set(e.option.optionId,{...e,tripId:trip.id,fingerprint:fingerprint(trip),preferenceRevision,expiresAt:Math.min(now+PLACEMENT_LIMITS.ttlMs,e.expiresAt??Infinity)})}
   return response;
  },
  propose(trip,id,input,store){
   const now=clock();prune(now);
   const r=refs.get(id);
   if(!only(input,['baseRevision'])||input.baseRevision!==trip.revision||!r||r.tripId!==trip.id||r.fingerprint!==fingerprint(trip)||trip.days.some(d=>!futureDay(d,now))){
    throw fail(409,'الخيار منتهي أو قديم أو لا يخص هذه الرحلة؛ اطلب معاينة جديدة');
   }
   if(r.preferenceRevision!==null&&store.getPreferences?.().revision!==r.preferenceRevision){
    throw fail(409,'تغيرت تفضيلات المسافر؛ اطلب معاينة جديدة');
   }
   const impact=placementImpact(trip,r.proposal.next,r.option.dayId,{walkDeltaKm:r.option.impact.walkDeltaKm});
   if(JSON.stringify(impact)!==JSON.stringify(r.option.impact)){throw fail(409,'تغير أثر الاقتراح')}
   const current=store.get(trip.id);
   if(!current||fingerprint(current)!==r.fingerprint){throw fail(409,'تغيرت الرحلة')}
   const existing=store.getProposal(id,trip.id);
   if(existing){
    if(fingerprint(existing)!==fingerprint(r.proposal)){throw fail(409,'تعارض معرف الاقتراح')}
   }else{
    store.putProposal(id,current,r.proposal);
   }
   return {id,...r.proposal,impact};
  }
 };
}
