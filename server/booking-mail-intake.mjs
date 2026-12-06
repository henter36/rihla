// Synthetic ingress adapter. The provider-specific webhook verifier and
// MIME/sender checks must precede this boundary in production. No public
// endpoint and no trust in headers copied out of email content.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {ingestBookingMail,ingestBookingMailWithModel} from './booking-inbox.mjs';
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const MAX_AGE=300000,MAX_BODY=512*1024;
const validKey=key=>Buffer.isBuffer(key)&&key.length===32;
function sign(key,at,body){
 return createHmac('sha256',key).update('rihla-forward-v1\0'+String(at)+'\0').update(body).digest();
}
function decode(raw){
 let body;
 try{body=JSON.parse(raw.toString('utf8'))}catch{throw fail('BOOKING_INTAKE_INVALID',400)}
 const keys=['recipient','deliveryId','html','issuerKey','senderVerified','text'];
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!keys.includes(k))||body.senderVerified!==true){
  throw fail('BOOKING_INTAKE_SENDER_UNVERIFIED',403);
 }
 if(typeof body.issuerKey!=='string'||!body.issuerKey.trim()||body.issuerKey.length>200){throw fail('BOOKING_INTAKE_INVALID',400)}
 if(body.text!==undefined&&typeof body.text!=='string'){throw fail('BOOKING_INTAKE_INVALID',400)}
 return {recipient:body.recipient,deliveryId:body.deliveryId,html:body.html,text:body.text,issuerKey:body.issuerKey,channel:'forward'};
}
export function createSyntheticMailIntake(db,{domain,signingKey,dedupKey,clock=Date.now,modelOptions}={}){
 if(!validKey(signingKey)||!validKey(dedupKey)||timingSafeEqual(signingKey,dedupKey)){throw fail('BOOKING_INTAKE_CONFIG_INVALID',500)}
 const auth=Buffer.from(signingKey),dedup=Buffer.from(dedupKey);
 let closed=false;
 function verified(raw,{timestamp,signature}={}){
   if(closed){throw fail('BOOKING_INTAKE_CLOSED',503)}
   if(!Buffer.isBuffer(raw)||!raw.length||raw.length>MAX_BODY){throw fail('BOOKING_INTAKE_INVALID',400)}
   const now=clock();
   if(!Number.isSafeInteger(now)||!Number.isSafeInteger(timestamp)||timestamp<0||Math.abs(now-timestamp)>MAX_AGE){throw fail('BOOKING_INTAKE_SIGNATURE_INVALID',401)}
   if(typeof signature!=='string'||! /^[a-f0-9]{64}$/.test(signature)||!timingSafeEqual(sign(auth,timestamp,raw),Buffer.from(signature,'hex'))){throw fail('BOOKING_INTAKE_SIGNATURE_INVALID',401)}
   return {input:decode(raw),now};
 }
 return Object.freeze({
  receive(raw,authHeaders){
   const {input,now}=verified(raw,authHeaders);
   return ingestBookingMail(db,input,{domain,key:dedup,clock:()=>now});
  },
  async receiveWithModel(raw,authHeaders){
   const {input,now}=verified(raw,authHeaders);
   const options=modelOptions??{};
   const key=Buffer.from(dedup);
   try{return await ingestBookingMailWithModel(db,input,{domain,key,clock:()=>now,env:options.env,fetcher:options.fetcher,canProcess:ownerId=>!closed&&options.canProcess?.(ownerId)===true})}
   finally{key.fill(0)}
  },
  close(){closed=true;auth.fill(0);dedup.fill(0)}
 });
}
