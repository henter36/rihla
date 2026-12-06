// Contract-shaped internal service. The caller supplies an authenticated
// owner store. HTTP exposure and send/approve are separate slices.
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
 return {id:request.id,tripId:request.tripId,activityId:request.activityId??'',revision:request.revision,status:request.status,reason,serviceType,serviceName:request.serviceName??'طلب حجز',date,zone,minute,windowStart,windowEnd,party,maxPrice,basedOnRequestId:null,createdAt:iso(request.createdAt),approvedAt:request.authorization?iso(request.authorization.approvedAt):null,expiresAt:request.authorization?iso(request.authorization.expiresAt):null,reply:replyView(request)};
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
export function createBookingRequestService({store,directory,newId=randomUUID}={}){
 if(typeof store?.get!=='function'||typeof store?.listConfirmedPlaces!=='function'||typeof directory?.match!=='function'){throw fail('BOOKING_REQUEST_SERVICE_INVALID',500)}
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
   const items=store.listBookingRequests().filter(r=>r.tripId===tripId).map(bookingRequestView);
   return {tripId,tripRevision:trip.revision,requestable,items};
  },
  create(tripId,input){
   if(!exact(input,fields)){throw fail('BOOKING_REQUEST_INPUT_INVALID',400)}
   if(input.basedOnRequestId!==null){throw fail('BOOKING_REQUEST_REPLACEMENT_NOT_READY')}
   const trip=ownedTrip(store,tripId);
   if(input.tripRevision!==trip.revision){throw fail('BOOKING_REQUEST_TRIP_STALE')}
   const match=directory.match(trip,store.listConfirmedPlaces(tripId),input.activityId);
   if(!match||match.date!==input.date||match.recipient.currency!==input.maxPrice?.currency){throw fail('BOOKING_ACTIVITY_NOT_REQUESTABLE')}
   const r=match.recipient;
   const terms={recipientId:r.id,serviceType:r.serviceType,serviceId:r.serviceId,date:input.date,zone:match.zone,minute:input.minute,windowStart:input.windowStart,windowEnd:input.windowEnd,party:input.party,maxPrice:input.maxPrice};
   return bookingRequestView(store.createBookingRequest({id:newId(),tripId,tripRevision:input.tripRevision,activityId:input.activityId,serviceName:r.serviceName,terms}));
  }
 });
}
