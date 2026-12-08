// #383: retain the historical identity for legacy facts while distinguishing
// new, explicit departure evidence. This is a comparison, not a booking merge.
import {createHmac} from 'node:crypto';
const hash=(key,scope,value)=>createHmac('sha256',key).update(JSON.stringify([scope,value])).digest('hex');
export function bookingFactIdentity(key,{ownerId,tripId,issuerKey,reference,extracted,reservationState}){
 const prefix=[ownerId,tripId,issuerKey,reference];
 const exact=hash(key,'booking-facts-v1',[...prefix,extracted,reservationState]);
 if(extracted?.kind!=='flight'||!Object.hasOwn(extracted,'flightSegments'))return {exact,legacy:null};
 const {flightSegments,...legacyFacts}=extracted;
 const legacy=hash(key,'booking-facts-v1',[...prefix,legacyFacts,reservationState]);
 return {exact,legacy};
}
