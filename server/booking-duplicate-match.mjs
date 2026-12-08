// #310: compare a trusted issuer-to-provider mapping and the exact reference
// against the owner's registered bookings, not the email sender/display name.
// A match is a review hint, not proof of the same service or cancellation.
import {projectTrip} from './trip-model.mjs';
const normalizedProvider=x=>typeof x==='string'?x.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
export function findRegisteredBooking(db,ownerId,provider,reference){
 const name=normalizedProvider(provider);
 if(!name||typeof reference!=='string'||!reference.trim())return null;
 const matches=[];
 for(const row of db.prepare('SELECT id,body FROM owned_trips WHERE owner_id=? ORDER BY id').all(ownerId)){
  const model=projectTrip(JSON.parse(row.body));
  for(const booking of model.bookings){
   if(normalizedProvider(booking.provider)===name&&booking.reference===reference){
    matches.push({tripId:row.id,bookingId:booking.id});
   }
  }
 }
 return matches.length===1?matches[0]:null;
}
