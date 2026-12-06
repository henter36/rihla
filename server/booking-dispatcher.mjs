// Internal dispatcher, not a public endpoint. All dependencies are trusted
// server configuration. Never retry a dispatching/unknown request on send.
import {randomUUID} from 'node:crypto';
import {beginBookingDispatch} from './booking-request.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const outcomes=new Set(['sent','unknown','not_sent']);
export function createBookingDispatcher({withStore,resolveRecipient,sender,journal,archiveOutgoing,canDispatch,clock=Date.now,newAttemptId=randomUUID}={}){
 if([withStore,resolveRecipient,archiveOutgoing,canDispatch].some(x=>typeof x!=='function')||typeof sender?.prepare!=='function'||typeof sender?.send!=='function'||typeof journal?.attemptOutcome!=='function'){throw fail('BOOKING_DISPATCH_CONFIG_INVALID')}
 function load(ownerId,requestId){
  const request=withStore(ownerId,store=>store.getBookingRequest(requestId));
  if(!request){throw fail('BOOKING_REQUEST_NOT_FOUND')}
  return request;
 }
 function record(ownerId,request,outcome){
  return withStore(ownerId,store=>store.recordBookingDispatch(request.id,{expectedRevision:request.revision,attemptId:request.attemptId,outcome}));
 }
 return Object.freeze({
  async dispatch({ownerId,requestId,expectedRevision}){
   const request=load(ownerId,requestId);
   if(request.status!=='approved'||request.revision!==expectedRevision||canDispatch(ownerId,request)!==true){throw fail('BOOKING_DISPATCH_NOT_AUTHORIZED')}
   const now=clock(),attemptId=newAttemptId(),recipient=resolveRecipient(request.terms.recipientId,request.terms.serviceId);
   // Validate recipient/configuration before consuming the local claim.
   const preview=beginBookingDispatch(request,{expectedRevision,attemptId},{now});
   sender.prepare({ownerId,request:preview,recipient,now});
   const claimed=withStore(ownerId,store=>store.beginBookingDispatch(requestId,{expectedRevision,attemptId}));
   // Record provider acceptance at the instant the trusted sender finishes,
   // atomically with the journal outcome. Old senders without receipts remain unknown in follow-up evaluation.
   const timedJournal={...journal,finish:input=>journal.finish({...input,...(input.outcome==='sent'?{acceptedAt:clock()}: {})})};
   let outcome='unknown';
   try{
    const sent=await sender.send({ownerId,request:claimed,recipient,journal:timedJournal,now:clock(),beforeSend:prepared=>{
     if(canDispatch(ownerId,claimed)!==true){return false}
     return archiveOutgoing({ownerId,request:claimed,prepared})===true;
    }});
    if(outcomes.has(sent?.outcome)){outcome=sent.outcome}
   }catch{/* A thrown transport/journal error is not proof of non-delivery. */}
   return record(ownerId,claimed,outcome);
  },
  recover({ownerId,requestId,expectedRevision}){
   // Trusted recovery must run only after the prior worker is known stopped.
   // It never invokes the sender or claims another attempt.
   const request=load(ownerId,requestId);
   if(request.status!=='dispatching'||request.revision!==expectedRevision){throw fail('BOOKING_DISPATCH_NOT_RECOVERABLE')}
   const prior=journal.attemptOutcome({ownerId,terms:request.terms,attemptId:request.attemptId});
   return record(ownerId,request,outcomes.has(prior)?prior:'unknown');
  }
 });
}
