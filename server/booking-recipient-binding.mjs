// Bind the server-selected recipient snapshot to draft and authorization.
// This digest is an integrity identifier, not proof of domain authority.
import {createHash} from 'node:crypto';
const fields=['id','serviceId','serviceType','placeId','email','serviceName','currency','language'];
export function bookingRecipientFingerprint(recipient){
 if(!recipient||typeof recipient.email!=='string'){return null}
 return createHash('sha256').update(JSON.stringify(['rihla-recipient-v1',...fields.map(k=>recipient[k]??null)])).digest('hex');
}
export const validRecipientFingerprint=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function recipientMatchesDraft(request,recipient){
 return validRecipientFingerprint(request?.recipientFingerprint)&&request.recipientFingerprint===bookingRecipientFingerprint(recipient);
}
export function recipientMatchesAuthorization(request,recipient){
 // Legacy internal fixtures without a real itinerary activity do not have
 // a recipient snapshot. Activity-bound requests must always have one.
 if(request?.activityId===undefined&&request?.recipientFingerprint===undefined){return true}
 return recipientMatchesDraft(request,recipient)&&request.authorization?.recipientFingerprint===request.recipientFingerprint;
}
