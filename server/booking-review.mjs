// The owner confirms the displayed facts; this is not provider verification.
// No mutation of itinerary or supplier, and no automatic acceptance.
import {createHash} from 'node:crypto';
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const text=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[<>\x00-\x1f\x7f]/.test(x);
const token=body=>createHash('sha256').update(body).digest('hex');
function eligible(item){
 const e=item?.extracted;
 if(item?.status!=='pending_link'||!e||item.reportedState==='reported_cancelled'||!['flight','lodging'].includes(e.kind)){return false}
 if(!text(e.title,200)||!text(e.city,120)||!date(e.startDate)||!Array.isArray(e.unverifiedFields)){return false}
 return e.kind==='lodging'?date(e.endDate)&&e.endDate>e.startDate:e.endDate===null||date(e.endDate)&&e.endDate>=e.startDate;
}
function fits(e,trip){
 const first=trip.days?.[0]?.date,last=trip.days?.at(-1)?.date;
 if(!date(first)||!date(last)||last<first){return false}
 return e.kind==='lodging'?first<last&&e.startDate<last&&e.endDate>first:e.startDate>=first&&e.startDate<=last&&(e.endDate===null||e.endDate<=last);
}
function read(db,ownerId,id){
 if(!text(id,128)){throw fail('BOOKING_REVIEW_INPUT_INVALID',400)}
 const row=db.prepare('SELECT id,trip_id,body FROM owned_booking_inbox WHERE owner_id=? AND id=?').get(ownerId,id);
 if(!row){throw fail('BOOKING_REVIEW_NOT_FOUND',404)}
 return row;
}
function tripRow(db,ownerId,id){
 const row=db.prepare('SELECT revision,body FROM owned_trips WHERE owner_id=? AND id=?').get(ownerId,id);
 if(!row){throw fail('BOOKING_REVIEW_TRIP_NOT_FOUND',404)}
 return row;
}
function validated(input){
 return input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===5&&text(input.id,128)&&text(input.tripId,200)&&Number.isSafeInteger(input.baseRevision)&&input.baseRevision>=1&&typeof input.reviewToken==='string'&&/^[a-f0-9]{64}$/.test(input.reviewToken)&&input.confirm===true;
}
export function bookingReviewAccess(db,ownerId,{clock=Date.now}={}){
 return Object.freeze({
  readBookingReview(id){
   const row=read(db,ownerId,id),item=JSON.parse(row.body);
   if(!eligible(item)){throw fail('BOOKING_REVIEW_NOT_ELIGIBLE',409)}
   return {item,reviewToken:token(row.body),boundTripId:row.trip_id};
  },
  confirmBookingReview(input){
   if(!validated(input)){throw fail('BOOKING_REVIEW_INPUT_INVALID',400)}
   db.exec('BEGIN IMMEDIATE');
   try{
    const row=read(db,ownerId,input.id),item=JSON.parse(row.body);
    if(token(row.body)!==input.reviewToken||!eligible(item)){throw fail('BOOKING_REVIEW_STALE',409)}
    if(row.trip_id!==null&&row.trip_id!==input.tripId){throw fail('BOOKING_REVIEW_TRIP_CONFLICT',409)}
    const trip=tripRow(db,ownerId,input.tripId);
    if(trip.revision!==input.baseRevision||!fits(item.extracted,JSON.parse(trip.body).trip)){throw fail('BOOKING_REVIEW_TRIP_CONFLICT',409)}
    const now=clock();
    if(!Number.isSafeInteger(now)||now<0||now>8640000000000000){throw fail('BOOKING_REVIEW_CLOCK_INVALID',500)}
    const next={...item,status:'linked',tripSuggestion:null,review:{state:'user_confirmed',tripId:input.tripId,reviewedAt:new Date(now).toISOString()}};
    const changed=db.prepare('UPDATE owned_booking_inbox SET trip_id=?,body=? WHERE owner_id=? AND id=? AND body=?').run(input.tripId,JSON.stringify(next),ownerId,row.id,row.body);
    if(changed.changes!==1){throw fail('BOOKING_REVIEW_STALE',409)}
    db.exec('COMMIT');return next;
   }catch(e){db.exec('ROLLBACK');throw e}
  }
 });
}
