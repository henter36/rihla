// Signed internal adapter boundary, NOT a public SES/SNS endpoint.
// The ingress verifier must independently establish sender authentication,
// exact envelope recipient and actual RFC thread identity. Never derive
// these assertions from raw message text or an LLM. Unstructured evidence
// cannot change booking state until the review flow is implemented.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {analyzeBookingReply} from './booking-reply-model.mjs';
import {recordBookingReply} from './booking-request.mjs';
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
const MAX_BODY=64*1024,MAX_AGE=300000;
const validKey=x=>Buffer.isBuffer(x)&&x.length===32;
const text=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n&&x.trim()===x&&!/[\x00-\x1f\x7f]/.test(x);
const owner=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const domain=x=>typeof x==='string'&&x.length<=190&&/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(x);
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function mailbox(x){
 if(typeof x!=='string'||x.length>254||!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(x)){return null}
 const i=x.lastIndexOf('@');
 return x.slice(0,i)+'@'+x.slice(i+1).toLowerCase();
}
const msgId=x=>text(x,254)&&/^<[^<>\s@]+@[^<>\s@]+>$/.test(x);
function signature(key,at,raw){
 return createHmac('sha256',key).update('rihla-booking-reply-intake-v1\0'+String(at)+'\0').update(raw).digest();
}
function validOptionalText(e,field,max,bytes=false){
 if(!Object.hasOwn(e,field)){return true}
 const value=e[field];
 if(field!=='text'&&value===null){return true}
 return typeof value==='string'&&(bytes?Buffer.byteLength(value):value.length)<=max;
}
function checkedEventShape(e,allowText){
 const keys=['recipient','sender','senderAuthenticated','messageId','inReplyTo','evidence','facts'];
 if(allowText&&e){keys.push(...['text','subject','language'].filter(field=>Object.hasOwn(e,field)))}
 return exact(e,keys)&&validOptionalText(e,'text',24000,true)&&validOptionalText(e,'subject',300)&&validOptionalText(e,'language',35);
}
function decode(raw,allowText=false){
 let e;
 try{e=JSON.parse(raw.toString('utf8'))}catch{throw fail('BOOKING_REPLY_EVENT_INVALID')}
 if(!checkedEventShape(e,allowText)){throw fail('BOOKING_REPLY_EVENT_INVALID')}
 if(!mailbox(e.recipient)||!mailbox(e.sender)||!msgId(e.messageId)||!msgId(e.inReplyTo)||e.messageId===e.inReplyTo){throw fail('BOOKING_REPLY_EVENT_INVALID')}
 if(!['provider_structured','human_reviewed','unstructured','model_candidate'].includes(e.evidence)){throw fail('BOOKING_REPLY_EVENT_INVALID')}
 if(e.senderAuthenticated!==true){throw fail('BOOKING_REPLY_SENDER_UNVERIFIED',403)}
 return e;
}
function replyAddress(key,replyDomain,ownerId,requestId){
 return 'booking-'+createHmac('sha256',key).update(JSON.stringify(['rihla-booking-reply-v1',ownerId,requestId])).digest('hex').slice(0,48)+'@'+replyDomain;
}
function checkedBinding(e,b,key,replyDomain){
 if(!b||!owner(b.ownerId)||!text(b.requestId,128)||!text(b.recipientId,200)){throw fail('BOOKING_REPLY_BINDING_UNKNOWN',404)}
 if(e.recipient!==replyAddress(key,replyDomain,b.ownerId,b.requestId)){throw fail('BOOKING_REPLY_BINDING_MISMATCH',403)}
 if(mailbox(e.sender)!==mailbox(b.expectedSender)||!msgId(b.outboundRfcMessageId)||e.inReplyTo!==b.outboundRfcMessageId){throw fail('BOOKING_REPLY_THREAD_MISMATCH',403)}
 return b;
}
function route(e,b,request,now,key){
 if(!request||request.id!==b.requestId||request.authorization?.terms?.recipientId!==b.recipientId){throw fail('BOOKING_REPLY_REQUEST_MISMATCH',409)}
 if(!['awaiting_reply','delivery_unknown','confirmed','declined','needs_action'].includes(request.status)){throw fail('BOOKING_REPLY_REQUEST_NOT_READY',409)}
 if(!['provider_structured','human_reviewed'].includes(e.evidence)||e.facts===null){
  return {status:'review_required',requestId:b.requestId,messageId:e.messageId,reason:'unverified_reply_facts'};
 }
 const keys=['serviceId','date','zone','minute','party','price','outcome','requiresPayment','extraDataRequested'];
 if(!exact(e.facts,keys)){return {status:'review_required',requestId:b.requestId,messageId:e.messageId,reason:'incomplete_reply_facts'}}
 const reply={messageId:createHmac('sha256',key).update(JSON.stringify(['rihla-reply-message-v1',b.ownerId,b.requestId,e.messageId])).digest('hex'),requestId:b.requestId,recipientId:b.recipientId,...e.facts};
 const input={expectedRevision:request.revision,reply,sourceVerified:true,threadMatched:true};
 let next;
 try{next=recordBookingReply(request,input,{now})}
 catch{return {status:'review_required',requestId:b.requestId,messageId:e.messageId,reason:'reply_state_or_facts_require_review'}}
 return {status:next===request?'duplicate':'ready',input};
}
export function createBookingReplyIntake({signingKey,replyKey,replyDomain,lookupBinding,loadRequest,applyReply,reviewOptions,archiveIncoming,clock=Date.now}={}){
 if(!validKey(signingKey)||!validKey(replyKey)||timingSafeEqual(signingKey,replyKey)||!domain(replyDomain)||[lookupBinding,loadRequest,applyReply].some(x=>typeof x!=='function')){throw fail('BOOKING_REPLY_CONFIG_INVALID',500)}
 if(archiveIncoming!==undefined&&typeof archiveIncoming!=='function'){throw fail('BOOKING_REPLY_CONFIG_INVALID',500)}
 const auth=Buffer.from(signingKey),key=Buffer.from(replyKey);
 let closed=false;
 function verified(raw,{timestamp,signature:provided}={},allowText=false){
   if(closed){throw fail('BOOKING_REPLY_INTAKE_CLOSED',503)}
   const now=clock();
   if(!Buffer.isBuffer(raw)||!raw.length||raw.length>MAX_BODY){throw fail('BOOKING_REPLY_EVENT_INVALID')}
   if(!Number.isSafeInteger(now)||!Number.isSafeInteger(timestamp)||timestamp<0||Math.abs(now-timestamp)>MAX_AGE||typeof provided!=='string'||!/^[a-f0-9]{64}$/.test(provided)){throw fail('BOOKING_REPLY_SIGNATURE_INVALID',401)}
   if(!timingSafeEqual(signature(auth,timestamp,raw),Buffer.from(provided,'hex'))){throw fail('BOOKING_REPLY_SIGNATURE_INVALID',401)}
   const e=decode(raw,allowText),b=checkedBinding(e,lookupBinding(e.recipient),key,replyDomain);
   const result=route(e,b,loadRequest(b.ownerId,b.requestId),now,key);
   return {e,b,result};
 }
 function apply({e,b,result}){
   if(result.status==='review_required'){return result}
   if(result.status==='duplicate'){return {status:'duplicate',requestId:b.requestId}}
   // Must be a synchronous durable CAS transaction scoped to this owner;
   // errors propagate; do not mark the event successful on failed write.
   const saved=applyReply(b.ownerId,b.requestId,result.input);
   if(!saved||saved.id!==b.requestId||saved.reply?.messageId!==result.input.reply.messageId){throw fail('BOOKING_REPLY_SAVE_FAILED',500)}
   return {status:'applied',requestId:b.requestId,requestStatus:saved.status};
 }
 return Object.freeze({
  receive(raw,headers){
   if(archiveIncoming){throw fail('BOOKING_REPLY_ARCHIVED_PATH_REQUIRED',409)}
   return apply(verified(raw,headers));
  },
  async receiveWithReview(raw,headers){
   const checked=verified(raw,headers,true);
   const {e,b,result}=checked;
   if(archiveIncoming){
    if(typeof e.text!=='string'||!e.text.trim()){throw fail('BOOKING_REPLY_TEXT_REQUIRED')}
    if(archiveIncoming({ownerId:b.ownerId,requestId:b.requestId,event:e})!==true){throw fail('BOOKING_REPLY_ARCHIVE_FAILED',503)}
   }
   if(result.status!=='review_required'){return apply(checked)}
   const options=reviewOptions;
   if(typeof options?.withStore!=='function'){throw fail('BOOKING_REPLY_REVIEW_NOT_CONFIGURED',503)}
   const messageKey=createHmac('sha256',key).update(JSON.stringify(['rihla-reply-message-v1',b.ownerId,b.requestId,e.messageId])).digest('hex');
   const withStore=fn=>options.withStore(b.ownerId,fn);
   const queued=withStore(store=>store.enqueueBookingReplyReview({requestId:b.requestId,messageKey,reason:result.reason}));
   const permitted=()=>!closed&&options.canProcess?.(b.ownerId)===true;
   if(!queued.created||!permitted()||typeof e.text!=='string'||!e.text.trim()){
    return {status:'review_required',review:queued.item,duplicate:!queued.created};
   }
   const processing=withStore(store=>store.claimBookingReplyReview(queued.item.id,queued.item.revision));
   let candidate=null;
   try{
    candidate=await analyzeBookingReply(e.text,{consent:true,env:options.env,fetcher:options.fetcher});
   }catch{/* no automatic retry */}
   if(!permitted()){candidate=null}
   const saved=withStore(store=>store.finishBookingReplyReview(processing.id,processing.revision,candidate));
   return {status:'review_required',review:saved,duplicate:false};
  },
  close(){closed=true;auth.fill(0);key.fill(0)}
 });
}
