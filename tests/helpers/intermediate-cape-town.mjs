// Synthetic structural reproduction of CAL05, not the private response.
import {calibrationTestClaims} from './traveler-calibration-cases.mjs';
export const capeTownRun='CPT-CAL-05-20270215';
const time=(day,at)=>day.date+'T'+at+':00+02:00';
function leg(day,template,id,fromId,toId,depart,arrive,durationMinutes){
 return {...structuredClone(template),id,fromId,toId,departAt:depart===null?null:time(day,depart),
  arriveAt:arrive===null?null:time(day,arrive),durationMinutes};
}
export function intermediateCapeTownClaims(){
 const raw=calibrationTestClaims(capeTownRun),hotel=raw.journey.lodging[0].chosenOptionId;
 // Both main transport timings were unresolved in CAL05.
 for(const segment of raw.journey.travelSegments){
  Object.assign(segment,{departAt:null,arriveAt:null,durationMinutes:null,timing:{basis:'unknown',citations:[]},
   duration:{basis:'unknown',citations:[]}});
 }
 const day=raw.days[3],first=day.visits[0],template=day.legs[1];
 const second={...structuredClone(first),id:'d4-aquarium',title:'Aquarium — synthetic',start:870};
 day.visits.push(second);
 day.legs.splice(1,1,
  leg(day,template,'d4-to-hotel',first.id,hotel,'11:55','12:40',45),
  leg(day,template,'d4-from-hotel',hotel,second.id,'14:15','14:30',15),
  leg(day,template,'d4-return-hotel',second.id,hotel,'15:40','16:00',20),
  leg(day,template,'d4-to-end',hotel,day.id+':end','16:30','16:45',15));
 const checkout=raw.days.at(-1),visit=checkout.visits[0],out=checkout.legs[1];
 visit.start=580;
 checkout.legs.splice(1,1,
  leg(checkout,out,'d6-to-hotel',visit.id,hotel,'10:40','11:00',20),
  leg(checkout,out,'d6-from-hotel',hotel,'end','13:30','14:30',60));
 return raw;
}
