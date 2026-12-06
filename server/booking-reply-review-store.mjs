// Trusted internal queue for reply evidence, not a booking confirmation.
// A caller must verify the sender and bind the reply before creating a row.
// Only opaque message fingerprints and normalized candidate facts persist.
import {randomUUID} from 'node:crypto';
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
const fields=['outcome','date','minute','party','price','requiresPayment','extraDataRequested'];
const reasons=['unverified_reply_facts','incomplete_reply_facts','reply_state_or_facts_require_review'];
const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const int=(v,a,b)=>Number.isSafeInteger(v)&&v>=a&&v<=b;
const fingerprint=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const price=v=>exact(v,['minor','currency'])&&int(v.minor,0,1000000000)&&typeof v.currency==='string'&&/^[A-Z]{3}$/.test(v.currency);
const validators={outcome:v=>['confirmed','declined','alternative','question'].includes(v),date,minute:v=>int(v,0,1439),party:v=>int(v,1,100),price,requiresPayment:v=>typeof v==='boolean',extraDataRequested:v=>typeof v==='boolean'};
function checkedCandidate(candidate){
 if(!exact(candidate,['facts','unverifiedFields','reviewRequired','evidenceType'])||candidate.reviewRequired!==true||candidate.evidenceType!=='model_candidate'||!exact(candidate.facts,fields)||!Array.isArray(candidate.unverifiedFields)||candidate.unverifiedFields.length!==fields.length||!fields.every(k=>candidate.unverifiedFields.includes(k))){throw fail('BOOKING_REPLY_CANDIDATE_INVALID',400)}
 if(!fields.every(k=>candidate.facts[k]===null||validators[k](candidate.facts[k]))){throw fail('BOOKING_REPLY_CANDIDATE_INVALID',400)}
 return structuredClone(candidate.facts);
}
export function initializeBookingReplyReviews(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_booking_reply_reviews(
 owner_id TEXT NOT NULL,id TEXT NOT NULL,request_id TEXT NOT NULL,message_key TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>=1),status TEXT NOT NULL CHECK(status IN ('pending','processing','review_required','unavailable')),
 received_at INTEGER NOT NULL,reason TEXT NOT NULL,facts TEXT,
 PRIMARY KEY(owner_id,id),UNIQUE(owner_id,request_id,message_key),
 FOREIGN KEY(owner_id,request_id) REFERENCES owned_booking_requests(owner_id,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS owned_booking_reply_review_request ON owned_booking_reply_reviews(owner_id,request_id);`);
}
function atomic(db,fn){
 db.exec('BEGIN IMMEDIATE');
 try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}
}
function view(row){
 if(!row){return null}
 return {id:row.id,requestId:row.request_id,revision:row.revision,status:row.status,receivedAt:new Date(row.received_at).toISOString(),reason:row.reason,facts:row.facts===null?null:JSON.parse(row.facts),reviewRequired:true};
}
export function bookingReplyReviewsAccess(db,ownerId,{clock=Date.now}={}){
 const read=db.prepare('SELECT * FROM owned_booking_reply_reviews WHERE owner_id=? AND id=?');
 const byMessage=db.prepare('SELECT * FROM owned_booking_reply_reviews WHERE owner_id=? AND request_id=? AND message_key=?');
 const list=db.prepare('SELECT * FROM owned_booking_reply_reviews WHERE owner_id=? ORDER BY received_at DESC,id');
 const count=db.prepare('SELECT COUNT(*) AS n FROM owned_booking_reply_reviews WHERE owner_id=?');
 const change=db.prepare('UPDATE owned_booking_reply_reviews SET revision=revision+1,status=?,facts=? WHERE owner_id=? AND id=? AND revision=? AND status=?');
 function advance(id,revision,from,to,facts){
  return atomic(db,()=>{
   const row=read.get(ownerId,id);
   if(!row){throw fail('BOOKING_REPLY_REVIEW_NOT_FOUND',404)}
   if(row.revision!==revision||row.status!==from){throw fail('BOOKING_REPLY_REVIEW_STALE')}
   if(change.run(to,facts,ownerId,id,revision,from).changes!==1){throw fail('BOOKING_REPLY_REVIEW_STALE')}
   return view(read.get(ownerId,id));
  });
 }
 return Object.freeze({
  listBookingReplyReviews:()=>list.all(ownerId).map(view),
  enqueueBookingReplyReview({requestId,messageKey,reason}){
   if(typeof requestId!=='string'||!fingerprint(messageKey)||!reasons.includes(reason)){throw fail('BOOKING_REPLY_REVIEW_INVALID',400)}
   return atomic(db,()=>{
    const existing=byMessage.get(ownerId,requestId,messageKey);
    if(existing){return {item:view(existing),created:false}}
    const request=db.prepare('SELECT body FROM owned_booking_requests WHERE owner_id=? AND id=?').get(ownerId,requestId);
    if(!request){throw fail('BOOKING_REQUEST_NOT_FOUND',404)}
    if(!['awaiting_reply','delivery_unknown','confirmed','declined','needs_action'].includes(JSON.parse(request.body).status)){throw fail('BOOKING_REPLY_REQUEST_NOT_READY')}
    if(count.get(ownerId).n>=1000){throw fail('BOOKING_REPLY_REVIEW_CAPACITY')}
    const now=clock();
    if(!int(now,0,8640000000000000)){throw fail('BOOKING_REPLY_REVIEW_CLOCK_INVALID',500)}
    const id=randomUUID();
    db.prepare("INSERT INTO owned_booking_reply_reviews VALUES(?,?,?,?,1,'pending',?,?,NULL)").run(ownerId,id,requestId,messageKey,now,reason);
    return {item:view(read.get(ownerId,id)),created:true};
   });
  },
  claimBookingReplyReview(id,revision){return advance(id,revision,'pending','processing',null)},
  finishBookingReplyReview(id,revision,candidate){
   if(candidate===null){return advance(id,revision,'processing','unavailable',null)}
   return advance(id,revision,'processing','review_required',JSON.stringify(checkedCandidate(candidate)));
  }
 });
}
// Never resurrect a model call from a snapshot. Original email is not stored.
export function freezeRestoredBookingReplyReviews(db){
 db.prepare("UPDATE owned_booking_reply_reviews SET revision=revision+1,status='unavailable' WHERE status IN ('pending','processing')").run();
}
