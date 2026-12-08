// Lodging is an overnight plan, not a day-long booking activity.
// Exact planned check-in/out slots are optional, separate from provider hours.
import {assess} from '../core/dist/engine.js';
import {localInstant} from './research-transport.mjs';
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const text=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
const int=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const dayMs=86400000,slotMinutes=15;
const slotId=(id,kind)=>'lodging-slot:'+id+':'+kind;
function normalizeStays(days,raw){
 if(days.length<2||days.some((d,i)=>i&&Date.parse(d.date)-Date.parse(days[i-1].date)!==dayMs)||!Array.isArray(raw)||raw.length<1||raw.length>days.length-1)throw fail('LODGING_NIGHTS_INVALID',400);
 const ids=new Set(),stays=[];let boundary=0;
 for(const s of raw){
  if(!only(s,['id','name','place','checkInDate','checkOutDate','checkInMinute','checkOutMinute'])||typeof s.id!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(s.id)||ids.has(s.id)||!text(s.name,200)||!text(s.place,300))throw fail('LODGING_STAY_INVALID',400);
  const a=days.findIndex(d=>d.date===s.checkInDate),b=days.findIndex(d=>d.date===s.checkOutDate);
  if(a!==boundary||b<=a)throw fail('LODGING_NIGHTS_INVALID',400);
  if(days.slice(a,b+1).some(d=>d.zone!==days[a].zone))throw fail('LODGING_ZONE_CHANGE_UNSUPPORTED',400);
  for(const k of ['checkInMinute','checkOutMinute'])if(s[k]!==undefined&&s[k]!==null&&!int(s[k],0,1440-slotMinutes))throw fail('LODGING_TIME_INVALID',400);
  const previous=stays.at(-1);
  if(previous&&previous.checkOutMinute!==null&&s.checkInMinute!=null&&previous.checkOutMinute+slotMinutes>s.checkInMinute)throw fail('LODGING_CHECKOUT_AFTER_CHECKIN',400);
  stays.push({id:s.id,name:s.name.trim(),place:s.place.trim(),checkInDate:s.checkInDate,checkOutDate:s.checkOutDate,checkInMinute:s.checkInMinute??null,checkOutMinute:s.checkOutMinute??null});ids.add(s.id);boundary=b;
 }
 if(boundary!==days.length-1)throw fail('LODGING_NIGHTS_INVALID',400);
 return stays;
}
function plannedSlots(stays){
 return stays.flatMap(s=>[['check-in',s.checkInDate,s.checkInMinute,'تسجيل دخول مخطط — '],['check-out',s.checkOutDate,s.checkOutMinute,'تسجيل خروج مخطط — ']].filter(x=>x[2]!==null).map(([kind,date,start,prefix])=>({date,activity:{id:slotId(s.id,kind),title:prefix+s.name,place:s.place,start,duration:slotMinutes,earliest:start,latest:start+slotMinutes,fixed:true}})));
}
export function validateLodgingPlan(trip){
 if(trip.lodgingPlan===undefined)return;
 const plan=trip.lodgingPlan;
 if(!only(plan,['stays','status'])||plan.status!=='user_planned')throw fail('LODGING_RECORD_INVALID');
 const stays=normalizeStays(trip.days,plan.stays);
 for(const s of stays){
  const a=trip.days.findIndex(d=>d.date===s.checkInDate),b=trip.days.findIndex(d=>d.date===s.checkOutDate);
  for(let i=a;i<b;i++)if(trip.days[i].endPlace!==s.place||trip.days[i+1].startPlace!==s.place)throw fail('LODGING_BASE_MISMATCH');
 }
 const expected=plannedSlots(stays),actual=trip.days.flatMap(d=>d.activities.filter(a=>a.id.startsWith('lodging-slot:')).map(a=>({date:d.date,activity:a})));
 if(expected.length!==actual.length||expected.some(x=>!actual.some(y=>x.date===y.date&&Object.entries(x.activity).every(([k,v])=>y.activity[k]===v)&&!y.activity.bookingKey)))throw fail('LODGING_SLOT_MISMATCH');
}
export function previewLodgingPlan(trip,raw,{now=Date.now()}={}){
 if(!only(raw,['baseRevision','stays'])||raw.baseRevision!==trip.revision)throw fail('LODGING_REVISION_CONFLICT');
 validateLodgingPlan(trip);
 if(trip.days.some(d=>d.activeResume||d.activities.some(a=>a.completed)||Date.parse(localInstant(d.date,d.start,d.zone))<=now))throw fail('LODGING_FUTURE_TRIP_REQUIRED');
 const stays=normalizeStays(trip.days,raw.stays),next=structuredClone(trip);
 if(trip.lodgingPlan&&JSON.stringify(trip.lodgingPlan.stays)===JSON.stringify(stays)&&trip.days.at(-1).endPlace===stays.at(-1).place)return {status:'lodging_unchanged',canAccept:false,saved:false};
 // Only remove markers created by this plan; all other fixed/booked items
 // remain unchanged. The first endpoint is preserved; departure defaults
 // to the final planned stay. A separate return plan is not a booking.
 const oldIds=new Set(plannedSlots(trip.lodgingPlan?.stays??[]).map(x=>x.activity.id));
 for(const d of next.days)d.activities=d.activities.filter(a=>!oldIds.has(a.id));
 for(const s of stays){
  const a=next.days.findIndex(d=>d.date===s.checkInDate),b=next.days.findIndex(d=>d.date===s.checkOutDate);
  for(let i=a;i<b;i++){next.days[i].endPlace=s.place;next.days[i+1].startPlace=s.place}
 }
 next.days.at(-1).endPlace=stays.at(-1).place;
 for(const {date,activity} of plannedSlots(stays)){
  if(next.days.some(d=>d.activities.some(a=>a.id===activity.id)))throw fail('LODGING_SLOT_ID_CONFLICT');
  const d=next.days.find(d=>d.date===date);d.activities.push(activity);d.activities.sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id));
 }
 next.lodgingPlan={status:'user_planned',stays};next.routes=[];
 validateLodgingPlan(next);
 const affected=next.days.filter((d,i)=>JSON.stringify(d)!==JSON.stringify(trip.days[i])).map(d=>d.id);
 const issues=assess(next).filter(i=>i.code!=='ROUTE_UNVERIFIED'),canAccept=!issues.some(i=>i.blocking);
 return {status:canAccept?'lodging_plan_preview':'lodging_plan_conflict',canAccept,saved:false,providerMutation:false,routeReviewRequired:true,affectedDays:affected,issues,stays:stays.map(s=>({...s,nights:(Date.parse(s.checkOutDate)-Date.parse(s.checkInDate))/dayMs})),days:next.days.map((d,i)=>({dayId:d.id,date:d.date,beforeStart:trip.days[i].startPlace,beforeEnd:trip.days[i].endPlace,afterStart:d.startPlace,afterEnd:d.endPlace,slots:d.activities.filter(a=>a.id.startsWith('lodging-slot:')).map(a=>({title:a.title,start:a.start,duration:a.duration}))})),proposal:{baseRevision:trip.revision,next},note:'خطة مبيت أدخلها المسافر؛ ليست تأكيد حجز. أوقات الدخول والخروج المخططة اختيارية ومدتها 15 دقيقة، وليست سياسة الفندق. يلزم مراجعة الانتقالات بعد الحفظ.'};
}
