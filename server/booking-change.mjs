// User-reported confirmation updates; no provider mutation. Preview is pure.
import {createHash} from 'node:crypto';
import {assess} from '../core/dist/engine.js';
import {validateCoreTrip} from './trip-model.mjs';
import {matchBookingActivities} from './booking-match.mjs';
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
const text=(v,n)=>typeof v==='string'&&v.trim()&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v);
const int=(v,a,b)=>Number.isSafeInteger(v)&&v>=a&&v<=b;
const types=['flight','hotel','car_rental','train','bus','restaurant','activity','other'];
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const key=(p,r,s)=>JSON.stringify([p,r,s]);
export function previewBookingChange(trip,raw,{now=Date.now()}={}){
 validateCoreTrip(trip);
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||raw.baseRevision!==trip.revision)throw fail('BOOKING_REVISION_CONFLICT');
 const allowed=['baseRevision','provider','reference','serviceRef','serviceType','status','dayId','title','place','start','duration','sourceRef','linkActivityId'];
 if(Object.keys(raw).some(k=>!allowed.includes(k))||!text(raw.provider,120)||!text(raw.reference,160)||!text(raw.serviceRef,160)||!types.includes(raw.serviceType)||!['confirmed','cancelled'].includes(raw.status)||!text(raw.sourceRef,250))throw fail('BOOKING_INPUT_INVALID',400);
 const provider=raw.provider.trim().toLowerCase(),reference=raw.reference.trim(),serviceRef=raw.serviceRef.trim(),bookingKey=key(provider,reference,serviceRef);
 const history=trip.bookingHistory??[],prior=history.filter(x=>x.bookingKey===bookingKey).at(-1),existingDay=trip.days.find(d=>d.activities.some(a=>a.bookingKey===bookingKey)),existing=existingDay?.activities.find(a=>a.bookingKey===bookingKey);
 // Legacy confirmation has no reliable service identity: require explicit
 // future reconciliation rather than silently splitting or duplicating it.
 if(trip.days.some(d=>d.activities.some(a=>a.bookingKey===JSON.stringify([provider,reference]))))throw fail('BOOKING_LEGACY_RECONCILIATION_REQUIRED');
 if(prior&&prior.serviceType!==raw.serviceType)throw fail('BOOKING_SERVICE_TYPE_CONFLICT');
 if(raw.status==='cancelled'&&['dayId','title','place','start','duration','linkActivityId'].some(k=>raw[k]!==undefined))throw fail('BOOKING_INPUT_INVALID',400);
 if(raw.status==='confirmed'&&(!text(raw.dayId,200)||!text(raw.title,200)||!text(raw.place,300)||!int(raw.start,0,1439)||!int(raw.duration,1,1440)||raw.start+raw.duration>1440||raw.linkActivityId!==undefined&&!text(raw.linkActivityId,2000)))throw fail('BOOKING_INPUT_INVALID',400);
 const service=raw.status==='confirmed'?{dayId:raw.dayId,title:raw.title.trim(),place:raw.place.trim(),start:raw.start,duration:raw.duration}:null;
 const signature=hash({bookingKey,serviceType:raw.serviceType,status:raw.status,service,sourceRef:raw.sourceRef.trim()});
 if(prior?.signature===signature)return {status:'booking_duplicate',canAccept:false,saved:false};
 if(history.some(h=>h.signature===signature))throw fail('BOOKING_OLD_OBSERVATION');
 if(prior?.status==='cancelled')throw fail('BOOKING_CANCELLED_SERVICE_REVIEW_REQUIRED');
 if(raw.status==='cancelled'&&!existing)throw fail('BOOKING_SERVICE_NOT_FOUND',404);
 if(existing?.completed||existingDay?.activeResume)throw fail('BOOKING_ACTIVE_OR_COMPLETED');
 const next=structuredClone(trip),affected=new Set(),before=existing?{dayId:existingDay.id,title:existing.title,place:existing.place,start:existing.start,duration:existing.duration,activityId:existing.id}:null;
 let activityId=existing?.id??'booking-service:'+hash(bookingKey),linked=false;
 if(existing){const d=next.days.find(d=>d.id===existingDay.id);d.activities=d.activities.filter(a=>a.id!==existing.id);affected.add(d.id)}
 if(service){
  const d=next.days.find(d=>d.id===service.dayId);
  if(!d)throw fail('BOOKING_DAY_NOT_FOUND',404);
  if(d.activeResume||d.activities.some(a=>a.completed))throw fail('BOOKING_ACTIVE_OR_COMPLETED');
  if(raw.linkActivityId!==undefined){
   if(existing)throw fail('BOOKING_LINK_INVALID');
   const match=d.activities.find(a=>a.id===raw.linkActivityId);
   // User chooses the exact existing item; no matching on name alone.
   if(!match||match.id.startsWith('lodging-slot:')||match.bookingKey||match.completed||match.title!==service.title||match.place!==service.place||match.start!==service.start||match.duration!==service.duration)throw fail('BOOKING_LINK_MISMATCH');
   activityId=match.id;linked=true;d.activities=d.activities.filter(a=>a.id!==activityId);
  }else if(!existing){
   const candidates=matchBookingActivities(trip,service);
   if(candidates.length){
    return {status:'booking_link_selection',canAccept:false,saved:false,candidates,note:'راجع النشاط المطابق أو تعارض الوقت، ثم أعد المعاينة بعد اختيار صريح. لم يُربط أي حجز.'};
   }
   if(d.activities.some(a=>a.title===service.title&&a.place===service.place&&a.start===service.start&&a.duration===service.duration)){
    throw fail('BOOKING_LINK_SELECTION_REQUIRED');
   }
  }
  if(next.days.some(d=>d.activities.some(a=>a.id===activityId)))throw fail('BOOKING_ACTIVITY_ID_CONFLICT');
  d.activities.push({id:activityId,title:service.title,place:service.place,start:service.start,duration:service.duration,earliest:service.start,latest:service.start+service.duration,fixed:true,bookingKey,bookingEvidence:'user'});
  d.activities.sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id));affected.add(d.id);
 }
 if(history.length>=500)throw fail('BOOKING_HISTORY_CAPACITY');
 // Old observations without explicit linkage evidence remain unknown.
 const linkedActivity=prior?prior.linkedActivity:linked;
 const observation={bookingKey,serviceType:raw.serviceType,status:raw.status,service,activityId,sourceRef:raw.sourceRef.trim(),signature,recordedAt:new Date(now).toISOString(),evidence:'user_reported',...(typeof linkedActivity==='boolean'?{linkedActivity}:{})};
 next.bookingHistory=[...history,observation];next.routes=[];
 const issues=assess(next).filter(i=>affected.has(i.day)&&i.code!=='ROUTE_UNVERIFIED');
 const canAccept=!issues.some(i=>i.blocking);
 validateCoreTrip(next);
 return {status:canAccept?'booking_change_preview':'booking_change_conflict',kind:raw.status==='cancelled'?'cancel':existing?'update':linked?'link':'add',before,after:service?{...service,activityId}:null,observation,affectedDays:[...affected],issues,canAccept,saved:false,routeReviewRequired:true,providerMutation:false,proposal:{baseRevision:trip.revision,next},note:'تأكيد أو تغيير أبلغ به المسافر. لا تعديل لدى المزود. بعد القبول تبقى المسارات غير متحققة.'};
}
