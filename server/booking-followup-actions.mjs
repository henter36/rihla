// Internal action candidates. Do not expose this new kind on the public
// ActionItem contract until UI and contract approval. Never offer new booking.
import {createHash} from 'node:crypto';
import {listBookingFollowups} from './booking-followup-service.mjs';
const messages={
 reply_overdue:['راجع طلب الحجز المتأخر','لم يصل رد موثق حتى الآن؛ يمكنك متابعة الطلب القائم دون طلب حجز جديد.',20],
 reply_received:['راجع رد جهة الحجز','وصل رد يحتاج مراجعة؛ لا يُعد تأكيدًا تلقائيًا.',10],
 outcome_requires_review:['تحقق من نتيجة طلب الحجز','لا يمكن الجزم بنتيجة الطلب؛ راجع المراسلات قبل أي محاولة أخرى.',10],
 transport_receipt_missing:['راجع حالة إرسال الطلب','لا يتوفر إيصال نقل مؤرخ للمحاولة؛ تحقق من الحالة.',15],
 service_time_near:['اقترب موعد الحجز','تحقق من الرد قبل التوجه إلى الموقع.',5],
 service_time_passed:['راجع نتيجة طلب الحجز','انقضى موعد الخدمة دون نتيجة محسومة.',15],
 service_time_unknown:['راجع توقيت الحجز','لا يتوفر توقيت محلي صالح لتقدير المهلة.',15],
 invalid_check_time:['راجع توقيت المتابعة','تعذر تحديد موعد المتابعة.',15],
 unknown_state:['راجع حالة طلب الحجز','حالة الطلب تحتاج تحققًا.',10]
};
function project(request,evaluation,trip,now){
 if(!['review','followup_due'].includes(evaluation.status)){return null}
 const copy=messages[evaluation.reason];
 if(!copy){return null}
 const target={bookingRequestId:request.id};
 const day=trip.days.find(d=>d.activities.some(a=>a.id===request.activityId));
 if(day){target.dayId=day.id;target.activityId=request.activityId}
 const [title,detail,priority]=copy;
 return {id:'booking-action:'+createHash('sha256').update(JSON.stringify([trip.id,request.id])).digest('hex'),kind:'review_booking_request',title,detail,priority,target,urgency:{reason:evaluation.reason,source:'booking_followup',checkedAt:new Date(now).toISOString()}};
}
export function bookingFollowupActions({ownerId,store,journal,tripId,clock=Date.now,policy={}}){
 const trip=store.get(tripId);
 if(!trip){return []}
 const now=clock(),requests=new Map(store.listBookingRequests().filter(r=>r.tripId===tripId).map(r=>[r.id,r]));
 const items=listBookingFollowups({ownerId,store,journal,clock:()=>now,policy}).filter(e=>e.tripId===tripId&&requests.has(e.requestId)).map(e=>project(requests.get(e.requestId),e,trip,now)).filter(Boolean);
 return items.sort((a,b)=>a.priority-b.priority||a.id.localeCompare(b.id));
}
