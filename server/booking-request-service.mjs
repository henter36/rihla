// Contract-shaped internal service. The caller supplies an authenticated
// owner store. HTTP exposure and send/approve are separate slices.
import {bookingRecipientFingerprint,recipientMatchesDraft} from './booking-recipient-binding.mjs';
import {randomUUID} from 'node:crypto';
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const fields=['activityId','tripRevision','date','minute','windowStart','windowEnd','party','maxPrice','basedOnRequestId'];
const iso=n=>new Date(n).toISOString();
function replyView(request){
 if(!request.reply||!Number.isSafeInteger(request.replyReceivedAt)){return null}
 const {outcome,date,minute,party,price,requiresPayment,extraDataRequested}=request.reply;
 return {outcome,date,minute,party,price,requiresPayment,extraDataRequested,receivedAt:iso(request.replyReceivedAt)};
}
export function bookingRequestView(request){
 const {serviceType,date,zone,minute,windowStart,windowEnd,party,maxPrice}=request.terms;
 const reason=['delivery_failed','reply_review_required'].includes(request.reason)?request.reason:null;
 return {id:request.id,tripId:request.tripId,activityId:request.activityId??'',revision:request.revision,status:request.status,reason,serviceType,serviceName:request.serviceName??'طلب حجز',date,zone,minute,windowStart,windowEnd,party,maxPrice,basedOnRequestId:request.basedOnRequestId??null,createdAt:iso(request.createdAt),approvedAt:request.authorization?iso(request.authorization.approvedAt):null,expiresAt:request.authorization?iso(request.authorization.expiresAt):null,reply:replyView(request)};
}
function ownedTrip(store,tripId){
 const trip=store.get(tripId);
 if(!trip){throw fail('TRIP_NOT_FOUND',404)}
 return trip;
}
function partyFor(trip){
 const n=(trip.travelers?.adults??1)+(trip.travelers?.children??0);
 return Number.isSafeInteger(n)&&n>=1&&n<=100?n:1;
}
export function createBookingRequestService({store,directory,dispatch,canSend=()=>false,clock=Date.now,newId=randomUUID}={}){
 if(typeof store?.get!=='function'||typeof store?.listConfirmedPlaces!=='function'||typeof directory?.match!=='function'){throw fail('BOOKING_REQUEST_SERVICE_INVALID',500)}
 function ownedRequest(tripId,id){
  ownedTrip(store,tripId);
  const request=store.getBookingRequest(id);
  if(!request||request.tripId!==tripId){throw fail('BOOKING_REQUEST_NOT_FOUND',404)}
  return request;
 }
 return Object.freeze({
  list(tripId){
   const trip=ownedTrip(store,tripId),places=store.listConfirmedPlaces(tripId),requestable=[];
   for(const day of trip.days){
    for(const activity of day.activities){
     const match=directory.match(trip,places,activity.id);
     if(!match){continue}
     const {serviceType,serviceName,currency}=match.recipient;
     requestable.push({activityId:activity.id,serviceType,serviceName,currency,defaultParty:partyFor(trip)});
    }
   }
   const items=store.listBookingRequests().filter(r=>r.tripId===tripId&&r.activityId).reverse().map(bookingRequestView);
   return {tripId,tripRevision:trip.revision,requestable,items};
  },
  async approve(tripId,id,input){
   if(!exact(input,['expectedRevision','confirm'])||input.confirm!==true){throw fail('BOOKING_REQUEST_INPUT_INVALID',400)}
   const request=ownedRequest(tripId,id);
   if(typeof dispatch!=='function'||canSend(request)!==true){throw fail('BOOKING_DISPATCH_UNAVAILABLE',503)}
   if(request.status!=='draft'||request.revision!==input.expectedRevision){throw fail('BOOKING_REQUEST_STALE')}
   const trip=ownedTrip(store,tripId),match=directory.match(trip,store.listConfirmedPlaces(tripId),request.activityId);
   if(!match||match.recipient.id!==request.terms.recipientId||match.recipient.serviceId!==request.terms.serviceId||match.recipient.currency!==request.terms.maxPrice.currency||match.date!==request.terms.date||match.zone!==request.terms.zone){throw fail('BOOKING_ACTIVITY_NOT_REQUESTABLE')}
   if(!recipientMatchesDraft(request,match.recipient)){throw fail('BOOKING_RECIPIENT_CHANGED')}
   const approved=store.approveBookingRequest(id,{...input,expiresAt:clock()+24*60*60000});
   return bookingRequestView(await dispatch(approved));
  },
  cancel(tripId,id,input){
   if(!exact(input,['expectedRevision'])){throw fail('BOOKING_REQUEST_INPUT_INVALID',400)}
   ownedRequest(tripId,id);
   return bookingRequestView(store.cancelBookingRequest(id,input));
  },
  messages(tripId,id){
   ownedRequest(tripId,id);
   return store.readBookingRequestMessages(tripId,id);
  },
  create(tripId,input){
   if(!exact(input,fields)){throw fail('BOOKING_REQUEST_INPUT_INVALID',400)}
   const trip=ownedTrip(store,tripId);
   if(input.tripRevision!==trip.revision){throw fail('BOOKING_REQUEST_TRIP_STALE')}
   const match=directory.match(trip,store.listConfirmedPlaces(tripId),input.activityId);
   if(!match||match.date!==input.date||match.recipient.currency!==input.maxPrice?.currency){throw fail('BOOKING_ACTIVITY_NOT_REQUESTABLE')}
   const r=match.recipient;
   const terms={recipientId:r.id,serviceType:r.serviceType,serviceId:r.serviceId,date:input.date,zone:match.zone,minute:input.minute,windowStart:input.windowStart,windowEnd:input.windowEnd,party:input.party,maxPrice:input.maxPrice};
   const draft={id:newId(),tripId,tripRevision:input.tripRevision,activityId:input.activityId,serviceName:r.serviceName,recipientFingerprint:bookingRecipientFingerprint(r),terms};
   if(input.basedOnRequestId===null){return bookingRequestView(store.createBookingRequest(draft))}
   if(typeof input.basedOnRequestId!=='string'||!input.basedOnRequestId){throw fail('BOOKING_REQUEST_INPUT_INVALID',400)}
   const previous=ownedRequest(tripId,input.basedOnRequestId);
   return bookingRequestView(store.replaceBookingRequest({...draft,basedOnRequestId:previous.id,expectedPreviousRevision:previous.revision}));
  }
 });
}
