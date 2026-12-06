// Read-only follow-up assessment. No email is sent or request modified.
// acceptedAt is a trusted transport receipt time, never the archive time.
// A human/model review candidate is evidence of a reply, not a confirmation.
const HOUR=3600000;
const clock=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
const minutes=x=>Number.isInteger(x)&&x>=0&&x<1440;
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
function localStamp(now,zone){
 if(typeof zone!=='string'||!zone.length){return null}
 try{
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const get=t=>parts.find(p=>p.type===t)?.value;
  return {date:get('year')+'-'+get('month')+'-'+get('day'),minute:Number(get('hour'))*60+Number(get('minute'))};
 }catch{return null}
}
function localRemaining(terms,now){
 const at=localStamp(now,terms?.zone);
 if(!at||!day(terms?.date)||!minutes(terms?.minute)){return null}
 // Civil-time estimate for urgency only; it is not a UTC deadline.
 // It can differ across DST changes. Do not schedule a transport from it.
 return (Date.parse(terms.date)-Date.parse(at.date))/60000+terms.minute-at.minute;
}
const result=(status,reason,checkAt=null)=>({status,reason,checkAt});
export function assessBookingFollowup(request,{now,acceptedAt=null,replyObserved=false,reviewPending=false,delayMs=24*HOUR,urgentMinutes=240}={}){
 if(!clock(now)||!Number.isSafeInteger(delayMs)||delayMs<HOUR||delayMs>7*24*HOUR||!Number.isInteger(urgentMinutes)||urgentMinutes<30||urgentMinutes>1440){throw Object.assign(new Error('BOOKING_FOLLOWUP_POLICY_INVALID'),{code:'BOOKING_FOLLOWUP_POLICY_INVALID'})}
 if(!request){return result('review','request_missing')}
 if(['confirmed','declined','cancelled'].includes(request.status)){return result('closed','request_closed')}
 if(['delivery_unknown','needs_action','dispatching'].includes(request.status)){return result('review','outcome_requires_review')}
 if(['draft','approved'].includes(request.status)){return result('inactive','not_dispatched')}
 if(request.status!=='awaiting_reply'){return result('review','unknown_state')}
 if(replyObserved!==false||reviewPending!==false||request.reply){return result('review','reply_received')}
 if(!clock(acceptedAt)||acceptedAt>now){return result('review','transport_receipt_missing')}
 const remaining=localRemaining(request.terms,now);
 if(remaining===null){return result('review','service_time_unknown')}
 if(remaining<=0){return result('review','service_time_passed')}
 if(remaining<=urgentMinutes){return result('review','service_time_near')}
 const checkAt=acceptedAt+delayMs;
 if(!clock(checkAt)){return result('review','invalid_check_time')}
 if(now>=checkAt){return result('followup_due','reply_overdue')}
 return result('waiting','awaiting_response',checkAt);
}
