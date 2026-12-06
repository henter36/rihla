// Internal adapter for independently authenticated transport evidence.
// Never infer an RFC Message-ID from the SES acceptance identifier, or trust
// fields from the inbound message itself. The injected verifier must prove
// provenance and the actual outbound RFC header, not just parse JSON.
import {createHmac} from 'node:crypto';
import {recipientMatchesAuthorization,validRecipientFingerprint} from './booking-recipient-binding.mjs';
const owner=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const rfc=x=>typeof x==='string'&&x.length<=254&&/^<[^<>\s@]+@[^<>\s@]+>$/.test(x)&&!/[\x00-\x1f\x7f]/.test(x);
const mailbox=x=>typeof x==='string'&&x.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(x);
const domain=x=>typeof x==='string'&&x.length<=190&&/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(x);
function expectedAlias(key,replyDomain,ownerId,requestId){
 return 'booking-'+createHmac('sha256',key).update(JSON.stringify(['rihla-booking-reply-v1',ownerId,requestId])).digest('hex').slice(0,48)+'@'+replyDomain;
}
export function createOutboundThreadVerifier({verifyTransportEvidence,journal,replyKey,replyDomain}={}){
 if(typeof verifyTransportEvidence!=='function'||typeof journal?.matchesProviderReceipt!=='function'||!Buffer.isBuffer(replyKey)||replyKey.length!==32||!domain(replyDomain)){throw new Error('BOOKING_THREAD_CONFIG_INVALID')}
 const key=Buffer.from(replyKey);let closed=false;
 return Object.freeze({
  async verify({ownerId,request,recipient,transportEvidence}){
   if(closed||!owner(ownerId)||!owner(request?.id)||!request.attemptId||!request.authorization||!validRecipientFingerprint(request.recipientFingerprint)||!['dispatching','awaiting_reply','delivery_unknown','confirmed','declined','needs_action'].includes(request.status)||!recipientMatchesAuthorization(request,recipient)||!mailbox(recipient?.email)){return null}
   if(recipient.id!==request.terms?.recipientId||recipient.serviceId!==request.terms?.serviceId){return null}
   const observed=await verifyTransportEvidence(transportEvidence);
   if(closed||!observed||!rfc(observed.rfcMessageId)||observed.toAddress!==recipient.email||observed.replyToAddress!==expectedAlias(key,replyDomain,ownerId,request.id)){return null}
   if(!journal.matchesProviderReceipt({ownerId,terms:request.terms,attemptId:request.attemptId,providerMessageId:observed.providerMessageId})){return null}
   return {ownerId,requestId:request.id,recipientId:recipient.id,expectedSender:recipient.email,outboundRfcMessageId:observed.rfcMessageId};
  },
  close(){closed=true;key.fill(0)}
 });
}
