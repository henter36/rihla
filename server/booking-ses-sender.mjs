// SES v2 transport; inject the official AWS SDK constructors at deployment.
// No network or credentials at module load. A provider MessageId means
// accepted for sending, not delivered or confirmed by the restaurant.
import {createHmac} from 'node:crypto';
const fail=code=>Object.assign(Error(code),{code});
const text=(x,max)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=max&&!/[<>\x00-\x1f\x7f]/.test(x);
const email=x=>typeof x==='string'&&x.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(x);
const domain=x=>typeof x==='string'&&x.length<=190&&/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(x);
const validMinute=x=>Number.isInteger(x)&&x>=0&&x<1440;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const hhmm=x=>String(Math.floor(x/60)).padStart(2,'0')+':'+String(x%60).padStart(2,'0');
function makeReplyAddress(ownerId,requestId,replyDomain,key){
 if(!text(ownerId,128)||!text(requestId,128)){throw fail('BOOKING_MAIL_ID_INVALID')}
 const token=createHmac('sha256',key).update(JSON.stringify(['rihla-booking-reply-v1',ownerId,requestId])).digest('hex').slice(0,48);
 return 'booking-'+token+'@'+replyDomain;
}
function validApproved(request,now){
 const a=request?.authorization,t=request?.terms;
 return request?.status==='dispatching'&&text(request.id,128)&&text(request.attemptId,128)&&Number.isSafeInteger(now)&&Number.isSafeInteger(a?.expiresAt)&&now<a.expiresAt&&t&&JSON.stringify(t)===JSON.stringify(a.terms);
}
function validMessageTerms(t){
 return ['restaurant','activity'].includes(t.serviceType)&&text(t.recipientId,200)&&text(t.serviceId,200)&&date(t.date)&&text(t.zone,100)&&validMinute(t.minute)&&Number.isSafeInteger(t.party)&&t.party>=1&&t.party<=100;
}
function buildMessage(terms,recipient,replyAddress,fromAddress){
 // The recipient directory is trusted server configuration. No caller
 // supplied subject, body, address or arbitrary headers are accepted.
 if(!recipient||recipient.id!==terms.recipientId||recipient.serviceId!==terms.serviceId||!email(recipient.email)||!text(recipient.serviceName,200)){throw fail('BOOKING_MAIL_RECIPIENT_UNVERIFIED')}
 const body=['Hello,','RIHLA is contacting you on behalf of a traveler to request a reservation.','Service: '+recipient.serviceName,'Date: '+terms.date,'Local time: '+hhmm(terms.minute)+' ('+terms.zone+')','Guests: '+terms.party,'Please confirm availability, total price and any conditions. If payment or more personal information is needed, please state the requirement rather than charging or requesting sensitive documents by email.','Please reply to this email. Thank you.','RIHLA travel assistant'].join('\n');
 return {FromEmailAddress:'RIHLA <'+fromAddress+'>',Destination:{ToAddresses:[recipient.email]},ReplyToAddresses:[replyAddress],Content:{Simple:{Subject:{Data:'Reservation request — RIHLA',Charset:'UTF-8'},Body:{Text:{Data:body,Charset:'UTF-8'}}}}};
}
export function createSesBookingSender({SESv2Client,SendEmailCommand,region,fromAddress,replyDomain,replyKey,enabled=false}={}){
 if(enabled!==true||typeof SESv2Client!=='function'||typeof SendEmailCommand!=='function'||!text(region,64)||!email(fromAddress)||!domain(replyDomain)||!Buffer.isBuffer(replyKey)||replyKey.length!==32){throw fail('BOOKING_SES_NOT_CONFIGURED')}
 const key=Buffer.from(replyKey),client=new SESv2Client({region,maxAttempts:1});
 let closed=false;
 return Object.freeze({
  prepare({ownerId,request,recipient,now=Date.now()}){
   if(closed||!validApproved(request,now)||!validMessageTerms(request.terms)){throw fail('BOOKING_MAIL_NOT_AUTHORIZED')}
   const address=makeReplyAddress(ownerId,request.id,replyDomain,key);
   const message=buildMessage(request.terms,recipient,address,fromAddress);
   return {replyAddress:address,message};
  },
  async send({ownerId,request,recipient,journal,now=Date.now()}){
   if(closed){throw fail('BOOKING_SES_NOT_CONFIGURED')}
   const prepared=this.prepare({ownerId,request,recipient,now});
   if(typeof journal?.claim!=='function'||typeof journal?.finish!=='function'){throw fail('BOOKING_DISPATCH_JOURNAL_REQUIRED')}
   const claim={ownerId,terms:request.terms,attemptId:request.attemptId,now};
   if(!journal.claim(claim)){return {outcome:'unknown',reason:'prior_dispatch_claim',replyAddress:prepared.replyAddress}}
   let outcome='unknown',messageId=null;
   try{
    const result=await client.send(new SendEmailCommand(prepared.message),{abortSignal:AbortSignal.timeout(30000)});
    if(text(result?.MessageId,256)){outcome='sent';messageId=result.MessageId}
   }catch{/* uncertain delivery; never retry automatically */}
   journal.finish({...claim,outcome});
   return {outcome,messageId,replyAddress:prepared.replyAddress};
  },
  close(){if(!closed){closed=true;key.fill(0);client.destroy?.()}}
 });
}
