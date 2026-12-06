// Pure internal state machine. Durable CAS, authenticated actor/recipient
// identity and channel dispatch must be implemented by a trusted caller.
// No network calls, automatic acceptance of alternatives, or payment here.
import {validRecipientFingerprint} from './booking-recipient-binding.mjs';
const fail=code=>Object.assign(Error(code),{code});
const text=(x,n)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=n&&!/[<>\x00-\x1f\x7f]/.test(x);
const int=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const money=x=>exact(x,['minor','currency'])&&int(x.minor,0,1000000000)&&typeof x.currency==='string'&&/^[A-Z]{3}$/.test(x.currency);
const zone=x=>{
 if(!text(x,100)){return false}
 try{new Intl.DateTimeFormat('en',{timeZone:x});return true}catch{return false}
};
function validTerms(t){
 if(!exact(t,['recipientId','serviceType','serviceId','date','zone','minute','windowStart','windowEnd','party','maxPrice'])){return false}
 if(!text(t.recipientId,200)||!text(t.serviceId,200)||!['restaurant','activity'].includes(t.serviceType)||!date(t.date)||!zone(t.zone)){return false}
 if(!int(t.windowStart,0,1439)||!int(t.windowEnd,t.windowStart,1439)||!int(t.minute,t.windowStart,t.windowEnd)){return false}
 return int(t.party,1,100)&&money(t.maxPrice);
}
function at(now){
 if(!int(now,0,8640000000000000)){throw fail('BOOKING_REQUEST_CLOCK_INVALID')}
 return now;
}
function revision(request,expected){
 if(!int(expected,1,Number.MAX_SAFE_INTEGER-1)||request?.revision!==expected){throw fail('BOOKING_REQUEST_STALE')}
}
function transition(request,status,patch={}){
 return {...request,...patch,status,revision:request.revision+1};
}
export function newBookingRequest({id,tripId,terms,activityId,serviceName,recipientFingerprint},{now=Date.now()}={}){
 if(!text(id,128)||!text(tripId,200)||!validTerms(terms)){throw fail('BOOKING_REQUEST_INVALID')}
 if((activityId!==undefined||serviceName!==undefined)&&(!text(activityId,200)||!text(serviceName,200))){throw fail('BOOKING_REQUEST_ACTIVITY_INVALID')}
 if(recipientFingerprint!==undefined&&!validRecipientFingerprint(recipientFingerprint)){throw fail('BOOKING_RECIPIENT_BINDING_INVALID')}
 return {id,tripId,...(recipientFingerprint===undefined?{}:{recipientFingerprint}),...(activityId===undefined?{}:{activityId,serviceName}),revision:1,status:'draft',terms:structuredClone(terms),createdAt:at(now),authorization:null,attemptId:null,reply:null};
}
export function approveBookingRequest(request,{expectedRevision,confirm,expiresAt},{now=Date.now()}={}){
 revision(request,expectedRevision);
 if(request.status!=='draft'||confirm!==true||!int(expiresAt,at(now)+1,8640000000000000)){throw fail('BOOKING_AUTHORIZATION_INVALID')}
 return transition(request,'approved',{authorization:{approvedAt:now,expiresAt,terms:structuredClone(request.terms),...(request.recipientFingerprint===undefined?{}:{recipientFingerprint:request.recipientFingerprint})}});
}
export function beginBookingDispatch(request,{expectedRevision,attemptId},{now=Date.now()}={}){
 revision(request,expectedRevision);
 if(request.status!=='approved'||!text(attemptId,128)||!request.authorization||at(now)>=request.authorization.expiresAt){throw fail('BOOKING_DISPATCH_NOT_AUTHORIZED')}
 if(request.recipientFingerprint!==request.authorization.recipientFingerprint){throw fail('BOOKING_RECIPIENT_CHANGED')}
 if(JSON.stringify(request.terms)!==JSON.stringify(request.authorization.terms)){throw fail('BOOKING_AUTHORIZATION_CHANGED')}
 return transition(request,'dispatching',{attemptId});
}
export function recordBookingDispatch(request,{expectedRevision,attemptId,outcome}){
 revision(request,expectedRevision);
 if(request.status!=='dispatching'||attemptId!==request.attemptId){throw fail('BOOKING_DISPATCH_CONFLICT')}
 if(outcome==='sent'){return transition(request,'awaiting_reply')}
 if(outcome==='unknown'){return transition(request,'delivery_unknown')}
 if(outcome==='not_sent'){return transition(request,'needs_action',{reason:'delivery_failed'})}
 throw fail('BOOKING_DISPATCH_OUTCOME_INVALID');
}
function validReply(reply){
 if(!exact(reply,['messageId','requestId','recipientId','serviceId','date','zone','minute','party','price','outcome','requiresPayment','extraDataRequested'])){return false}
 if(!['confirmed','declined','alternative','question'].includes(reply.outcome)||!text(reply.messageId,200)||!text(reply.requestId,128)||!text(reply.recipientId,200)||!text(reply.serviceId,200)){return false}
 return date(reply.date)&&zone(reply.zone)&&int(reply.minute,0,1439)&&int(reply.party,1,100)&&(reply.price===null||money(reply.price))&&typeof reply.requiresPayment==='boolean'&&typeof reply.extraDataRequested==='boolean';
}
function withinTerms(reply,terms){
 return reply.serviceId===terms.serviceId&&reply.date===terms.date&&reply.zone===terms.zone&&reply.minute===terms.minute&&reply.party===terms.party&&reply.price!==null&&reply.price.currency===terms.maxPrice.currency&&reply.price.minor<=terms.maxPrice.minor&&!reply.requiresPayment&&!reply.extraDataRequested;
}
// The trusted receiving adapter must authenticate source and match the
// request thread before calling this function; a model's claim is not proof.
export function recordBookingReply(request,{expectedRevision,reply,sourceVerified,threadMatched},{now=Date.now()}={}){
 if(request.reply?.messageId===reply?.messageId&&validReply(reply)&&JSON.stringify(request.reply)===JSON.stringify(reply)&&sourceVerified===true&&threadMatched===true){return request}
 revision(request,expectedRevision);
 if(!['awaiting_reply','delivery_unknown'].includes(request.status)||sourceVerified!==true||threadMatched!==true||!validReply(reply)){throw fail('BOOKING_REPLY_UNVERIFIED')}
 const terms=request.authorization.terms;
 if(reply.requestId!==request.id||reply.recipientId!==terms.recipientId){throw fail('BOOKING_REPLY_MISMATCH')}
 const patch={reply:structuredClone(reply),replyReceivedAt:at(now)};
 if(reply.outcome==='declined'&&reply.serviceId===terms.serviceId){return transition(request,'declined',patch)}
 if(reply.outcome==='confirmed'&&at(now)<request.authorization.expiresAt&&withinTerms(reply,terms)){return transition(request,'confirmed',patch)}
 return transition(request,'needs_action',{...patch,reason:'reply_review_required'});
}

export function cancelBookingRequest(request,{expectedRevision}){
 revision(request,expectedRevision);
 if(!['draft','needs_action','declined','delivery_unknown'].includes(request.status)){throw fail('BOOKING_REQUEST_CANCEL_CONFLICT')}
 // Local closure only. Retain the previous outcome and attempt identity.
 return transition(request,'cancelled',{closedFrom:request.status});
}
