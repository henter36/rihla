import {DatabaseSync} from 'node:sqlite';
import {start,terms,trip as basicTrip} from './booking-request-fixture.mjs';
export const activityId='dinner-stop';
export const entry={id:terms.recipientId,serviceId:terms.serviceId,serviceName:'Dinner reservation',serviceType:terms.serviceType,currency:terms.maxPrice.currency,email:'venue@example.invalid',placeId:'verified_place',sourceUrl:'https://example.invalid/contact',verifiedAt:new Date(start).toISOString(),approved:true,activityTitles:['Dinner'],language:'es'};
export function trip(id){
 const item=basicTrip(id);
 item.days[0].activities.push({id:activityId,title:'Dinner',place:'Venue',start:terms.minute,duration:60,earliest:540,latest:1320,fixed:false});
 return item;
}
export const draft={activityId,tripRevision:1,date:terms.date,minute:terms.minute,windowStart:terms.windowStart,windowEnd:terms.windowEnd,party:terms.party,maxPrice:terms.maxPrice,basedOnRequestId:null};
export function bindPlace({store,dbPath,ownerId,tripId}){
 const stop=store.getModel(tripId).days[0].items.find(x=>x.activityId===activityId);
 const db=new DatabaseSync(dbPath);
 try{db.prepare('INSERT INTO owned_confirmed_places VALUES(?,?,?,?,?,?,?,?,?)').run(ownerId,tripId,'d1',stop.id,terms.date,terms.zone,'Venue',entry.placeId,start)}finally{db.close()}
}
