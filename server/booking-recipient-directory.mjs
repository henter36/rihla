// Operator-approved directory. No network lookup or email address supplied
// by a traveler. A missing match affects booking only, not the itinerary.
import {projectTrip} from './trip-model.mjs';
const fail=code=>Object.assign(Error(code),{code});
const text=(x,n)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=n&&!/[<>\x00-\x1f\x7f]/.test(x);
const identifier=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(x);
const currency=x=>typeof x==='string'&&/^[A-Z]{3}$/.test(x);
const mailbox=x=>typeof x==='string'&&x.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(x);
function validSource(x){
 try{const u=new URL(x);return typeof x==='string'&&x.length<=2000&&u.protocol==='https:'&&!u.username&&!u.password&&!u.hash}catch{return false}
}
export function validBookingRecipientEntry(e){
 if(!e||!identifier(e.id)||!identifier(e.serviceId)||!text(e.serviceName,200)||!['restaurant','activity'].includes(e.serviceType)||!currency(e.currency)||!mailbox(e.email)||!identifier(e.placeId)||!validSource(e.sourceUrl)||e.approved!==true){return false}
 if(!Array.isArray(e.activityTitles)||!e.activityTitles.length||e.activityTitles.length>50||!e.activityTitles.every(t=>text(t,200))){return false}
 const verified=Date.parse(e.verifiedAt);
 const expires=e.expiresAt===undefined?null:Date.parse(e.expiresAt);
 if(expires!==null&&(!Number.isFinite(expires)||new Date(expires).toISOString()!==e.expiresAt||expires<=verified)){return false}
 return Number.isFinite(verified)&&new Date(verified).toISOString()===e.verifiedAt&&(e.language===undefined||typeof e.language==='string'&&/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(e.language));
}
const pair=(id,service)=>JSON.stringify([id,service]);
export function createBookingRecipientDirectory({entries=[],clock=Date.now}={}){
 if(!Array.isArray(entries)||entries.length>10000){throw fail('BOOKING_DIRECTORY_INVALID')}
 const byService=new Map(),byPlace=new Map();
 for(const entry of entries){
  if(!validBookingRecipientEntry(entry)||Date.parse(entry.verifiedAt)>clock()){throw fail('BOOKING_DIRECTORY_INVALID')}
  const e=structuredClone(entry),k=pair(e.id,e.serviceId);
  if(byService.has(k)){throw fail('BOOKING_DIRECTORY_DUPLICATE')}
  byService.set(k,e);
  const group=byPlace.get(e.placeId)??[];
  group.push(e);byPlace.set(e.placeId,group);
 }
 const current=e=>!!e&&(e.expiresAt===undefined||Date.parse(e.expiresAt)>clock());
 return Object.freeze({
  resolveRecipient(id,serviceId){const e=byService.get(pair(id,serviceId));return current(e)?structuredClone(e):null},
  match(trip,confirmedPlaces,activityId){
   const days=trip.days.filter(d=>d.activities.some(a=>a.id===activityId));
   if(days.length!==1){return null}
   const day=days[0],activities=day.activities.filter(a=>a.id===activityId);
   if(activities.length!==1){return null}
   const activity=activities[0];
   if(activity.completed||activity.bookingKey){return null}
   const projected=projectTrip(trip).days.find(d=>d.id===day.id)?.items.find(i=>i.kind==='activity'&&i.activityId===activityId);
   if(!projected){return null}
   const places=confirmedPlaces.filter(p=>p.dayId===day.id&&p.stopId===projected.id&&p.label===activity.place);
   if(places.length!==1){return null}
   const matches=(byPlace.get(places[0].placeId)??[]).filter(e=>current(e)&&e.activityTitles.includes(activity.title));
   if(matches.length!==1){return null}
   return {recipient:structuredClone(matches[0]),dayId:day.id,date:day.date,zone:day.zone};
  }
 });
}
