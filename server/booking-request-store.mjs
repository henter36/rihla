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
function tripMatches(db,ownerId,request,revision,now){
 const row=db.prepare('SELECT revision,body FROM owned_trips WHERE owner_id=? AND id=?').get(ownerId,request.tripId);
 if(!row){throw fail('BOOKING_REQUEST_TRIP_NOT_FOUND',404)}
 if(row.revision!==revision){throw fail('BOOKING_REQUEST_TRIP_STALE')}
 const t=request.terms,trip=JSON.parse(row.body).trip;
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
 function advance(id,input,transition,checkTrip=false){
  return atomic(db,()=>{
   const row=read.get(ownerId,id),current=stored(row);
   if(!current){throw fail('BOOKING_REQUEST_NOT_FOUND',404)}
   const {tripRevision,...request}=current,now=clock();
   if(checkTrip){tripMatches(db,ownerId,request,tripRevision,now)}
   const next=transition(request,input,{now});
   if(next===request){return current}
   if(next.attemptId!==null&&db.prepare('SELECT 1 FROM owned_booking_requests WHERE owner_id=? AND attempt_id=? AND id<>?').get(ownerId,next.attemptId,id)){throw fail('BOOKING_REQUEST_ATTEMPT_REUSED')}
   if(update.run(next.revision,next.attemptId,JSON.stringify(next),ownerId,id,request.revision).changes!==1){throw fail('BOOKING_REQUEST_STALE')}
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
    if(list.all(ownerId).length>=MAX_REQUESTS){throw fail('BOOKING_REQUEST_CAPACITY')}
    if(insert.run(ownerId,request.id,request.tripId,request.revision,input.tripRevision,identity(request),null,JSON.stringify(request)).changes!==1){throw fail('BOOKING_REQUEST_DUPLICATE')}
    return {...request,tripRevision:input.tripRevision};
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
