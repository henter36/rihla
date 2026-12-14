import {isNativeUnifiedTrip} from './unified-trip-record.mjs';
import {isNativeReferenceTrip} from './owned-trip-record-reader.mjs';
// Internal owner-scoped durable state transitions. No provider calls here.
import {createHash} from 'node:crypto';
import {newBookingRequest,approveBookingRequest,beginBookingDispatch,recordBookingDispatch,recordBookingReply,cancelBookingRequest} from './booking-request.mjs';
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
const MAX_REQUESTS=500;
export function initializeBookingRequests(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_booking_requests(
 owner_id TEXT NOT NULL,id TEXT NOT NULL,trip_id TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>=1),trip_revision INTEGER NOT NULL,
 identity_key TEXT NOT NULL,attempt_id TEXT,body TEXT NOT NULL,
 PRIMARY KEY(owner_id,id),UNIQUE(owner_id,identity_key),UNIQUE(owner_id,attempt_id),
 FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS owned_booking_requests_trip ON owned_booking_requests(owner_id,trip_id);`);
}
function atomic(db,fn){
 db.exec('BEGIN IMMEDIATE');
 try{const result=fn();db.exec('COMMIT');return result}
 catch(e){db.exec('ROLLBACK');throw e}
}
function identity(request){
 const t=request.terms;
 return createHash('sha256').update(JSON.stringify([request.tripId,t.recipientId,t.serviceType,t.serviceId,t.date,t.zone,t.minute])).digest('hex');
}
function historicIdentity(request){return createHash('sha256').update(JSON.stringify(['closed-request-v1',request.id])).digest('hex')}
function sameService(a,b){return ['recipientId','serviceType','serviceId'].every(k=>a.terms[k]===b.terms[k])}
function mayHaveReservation(r){
 const status=r.status==='cancelled'?r.closedFrom:r.status;
 if(['draft','approved','dispatching','awaiting_reply','delivery_unknown','confirmed'].includes(status)){return status!=='draft'||r.status!=='cancelled'}
 return status==='needs_action'&&r.reason!=='delivery_failed'&&r.reply?.outcome!=='alternative';
}
function replacementEvidence(previous,request){
 const nonSend=previous.status==='needs_action'&&previous.reason==='delivery_failed'&&typeof previous.attemptId==='string';
 const rejected=previous.status==='declined'&&previous.reply?.outcome==='declined';
 const alternative=previous.status==='needs_action'&&previous.reply?.outcome==='alternative'&&previous.reply.serviceId===previous.terms.serviceId;
 if(!nonSend&&!rejected&&!alternative){throw fail('BOOKING_REQUEST_REPLACEMENT_UNSAFE')}
 const sameSlot=identity(previous)===identity(request);
 if(sameSlot&&!nonSend){throw fail('BOOKING_REQUEST_RECONCILIATION_REQUIRED')}
 return {nonSend,sameSlot};
}
function replacementDraft(request,previous,{nonSend,sameSlot}){
 const next={...request,basedOnRequestId:previous.id};
 if(nonSend){next.previousNonSend={attemptId:previous.attemptId,terms:structuredClone(previous.terms)}}
 if(sameSlot){next.retryAttemptId=previous.attemptId}
 return next;
}
function tripMatches(db,ownerId,request,revision,now){
 const row=db.prepare('SELECT revision,body FROM owned_trips WHERE owner_id=? AND id=?').get(ownerId,request.tripId);
 if(!row){throw fail('BOOKING_REQUEST_TRIP_NOT_FOUND',404)}
 if(row.revision!==revision){throw fail('BOOKING_REQUEST_TRIP_STALE')}
 const record=JSON.parse(row.body);
 if(isNativeReferenceTrip(record)){throw fail('REFERENCE_TRIP_REQUIRES_NATIVE_READER')}
 if(isNativeUnifiedTrip(record)){throw fail('UNIFIED_TRIP_REQUIRES_NATIVE_READER')}
 const t=request.terms,trip=record.trip;
 const day=trip.days.find(d=>d.date===t.date&&d.zone===t.zone);
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:t.zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
 const get=type=>parts.find(p=>p.type===type)?.value;
 const today=get('year')+'-'+get('month')+'-'+get('day');
 if(!day||t.date<today||t.date===today&&t.minute<=Number(get('hour'))*60+Number(get('minute'))){throw fail('BOOKING_REQUEST_DATE_INVALID')}
}
function stored(row){
 if(!row){return null}
 const request=JSON.parse(row.body);
 if(request.id!==row.id||request.tripId!==row.trip_id||request.revision!==row.revision||request.attemptId!==row.attempt_id){throw fail('BOOKING_REQUEST_RECORD_MISMATCH',500)}
 return {...request,tripRevision:row.trip_revision};
}
export function bookingRequestsAccess(db,ownerId,{clock=Date.now}={}){
 const read=db.prepare('SELECT * FROM owned_booking_requests WHERE owner_id=? AND id=?');
 const list=db.prepare('SELECT * FROM owned_booking_requests WHERE owner_id=? ORDER BY rowid DESC');
 const insert=db.prepare('INSERT INTO owned_booking_requests(owner_id,id,trip_id,revision,trip_revision,identity_key,attempt_id,body) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING');
 const update=db.prepare('UPDATE owned_booking_requests SET revision=?,attempt_id=?,body=? WHERE owner_id=? AND id=? AND revision=?');
 const closeOld=db.prepare('UPDATE owned_booking_requests SET revision=?,identity_key=?,body=? WHERE owner_id=? AND id=? AND revision=?');
 function advance(id,input,transition,checkTrip=false){
  return atomic(db,()=>{
   const row=read.get(ownerId,id),current=stored(row);
   if(!current){throw fail('BOOKING_REQUEST_NOT_FOUND',404)}
   const {tripRevision,...request}=current,now=clock();
   if(checkTrip){tripMatches(db,ownerId,request,tripRevision,now)}
   const next=transition(request,input,{now});
   if(next===request){return current}
   if(next.attemptId!==null&&db.prepare('SELECT 1 FROM owned_booking_requests WHERE owner_id=? AND attempt_id=? AND id<>?').get(ownerId,next.attemptId,id)){throw fail('BOOKING_REQUEST_ATTEMPT_REUSED')}
   const changed=next.status==='cancelled'&&request.status==='draft'
    ?closeOld.run(next.revision,historicIdentity(request),JSON.stringify(next),ownerId,id,request.revision)
    :update.run(next.revision,next.attemptId,JSON.stringify(next),ownerId,id,request.revision);
   if(changed.changes!==1){throw fail('BOOKING_REQUEST_STALE')}
   return {...next,tripRevision};
  });
 }
 return Object.freeze({
  listBookingRequests:()=>list.all(ownerId).map(stored),
  getBookingRequest:id=>stored(read.get(ownerId,id)),
  createBookingRequest(input){
   return atomic(db,()=>{
    const now=clock(),request=newBookingRequest(input,{now});
    tripMatches(db,ownerId,request,input.tripRevision,now);
    const all=list.all(ownerId).map(stored);
    if(all.length>=MAX_REQUESTS){throw fail('BOOKING_REQUEST_CAPACITY')}
    if(request.activityId&&all.some(r=>r.tripId===request.tripId&&r.activityId===request.activityId&&mayHaveReservation(r))){throw fail('BOOKING_REQUEST_ACTIVITY_ACTIVE')}
    if(insert.run(ownerId,request.id,request.tripId,request.revision,input.tripRevision,identity(request),null,JSON.stringify(request)).changes!==1){throw fail('BOOKING_REQUEST_DUPLICATE')}
    return {...request,tripRevision:input.tripRevision};
   });
  },
  replaceBookingRequest(input){
   return atomic(db,()=>{
    const now=clock(),request=newBookingRequest(input,{now}),row=read.get(ownerId,input.basedOnRequestId),previous=stored(row);
    if(!previous||previous.tripId!==request.tripId||!request.activityId||previous.activityId!==request.activityId||!sameService(previous,request)){throw fail('BOOKING_REQUEST_NOT_FOUND',404)}
    if(previous.revision!==input.expectedPreviousRevision){throw fail('BOOKING_REQUEST_STALE')}
    const evidence=replacementEvidence(previous,request);
    tripMatches(db,ownerId,request,input.tripRevision,now);
    const all=list.all(ownerId).map(stored);
    if(all.length>=MAX_REQUESTS){throw fail('BOOKING_REQUEST_CAPACITY')}
    if(all.some(r=>r.id!==previous.id&&r.tripId===request.tripId&&r.activityId===request.activityId&&mayHaveReservation(r))){throw fail('BOOKING_REQUEST_ACTIVITY_ACTIVE')}
    const closed={...cancelBookingRequest(previous,{expectedRevision:previous.revision}),supersededBy:request.id};
    delete closed.tripRevision;
    const next=replacementDraft(request,previous,evidence);
    if(closeOld.run(closed.revision,evidence.sameSlot?historicIdentity(previous):row.identity_key,JSON.stringify(closed),ownerId,previous.id,previous.revision).changes!==1){throw fail('BOOKING_REQUEST_STALE')}
    if(insert.run(ownerId,next.id,next.tripId,next.revision,input.tripRevision,identity(next),null,JSON.stringify(next)).changes!==1){throw fail('BOOKING_REQUEST_DUPLICATE')}
    return {...next,tripRevision:input.tripRevision};
   });
  },
  approveBookingRequest:(id,input)=>advance(id,input,approveBookingRequest,true),
  beginBookingDispatch:(id,input)=>advance(id,input,beginBookingDispatch,true),
  recordBookingDispatch:(id,input)=>advance(id,input,recordBookingDispatch),
  recordBookingReply:(id,input)=>advance(id,input,recordBookingReply),
  cancelBookingRequest:(id,input)=>advance(id,input,cancelBookingRequest)
 });
}
// Restoring a historical snapshot may resurrect an already-sent request.
// No restored draft/approval can dispatch until reconciled by a future flow.
export function freezeRestoredBookingRequests(db){
 const rows=db.prepare('SELECT * FROM owned_booking_requests').all();
 const update=db.prepare('UPDATE owned_booking_requests SET revision=?,body=? WHERE owner_id=? AND id=?');
 for(const row of rows){
  const request=JSON.parse(row.body);
  if(!['draft','approved','dispatching'].includes(request.status)){continue}
  const next={...request,revision:request.revision+1,status:request.status==='dispatching'?'delivery_unknown':'needs_action',reason:'restore_reconciliation_required'};
  update.run(next.revision,JSON.stringify(next),row.owner_id,row.id);
 }
}
