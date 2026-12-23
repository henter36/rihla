// Structural regression for CAL-04, public synthetic places only.
// Exercise the real normalizer and retain five visits on three active days.
export function conditionalMadrid(claims){
 const [arrival,,excursion,departure]=claims.days;
 Object.assign(arrival.legs[0],{fromId:'start',mode:'taxi'});
 arrival.legs[1].mode='walk';
 for(const segment of claims.journey.travelSegments){
  Object.assign(segment,{departAt:null,arriveAt:null,durationMinutes:null,
   timing:{basis:'unknown',citations:[]},duration:{basis:'unknown',citations:[]}});
 }
 excursion.endPlace=structuredClone(excursion.startPlace);
 excursion.visits[0].durationMinutes=60;
 const extra=departure.visits[0];
 Object.assign(extra,{id:'d3-v2',start:870,title:'زيارة إشبيلية الثانية — اصطناعية',durationMinutes:60});
 excursion.visits.push(extra);
 const stamp=time=>excursion.date+'T'+time+':00+01:00';
 const last=excursion.legs.pop();
 excursion.legs.push({...last,toId:extra.id,departAt:stamp('14:00'),arriveAt:stamp('14:30'),durationMinutes:30},
  {...last,id:'d3-l3',fromId:extra.id,departAt:stamp('15:30'),arriveAt:stamp('16:30'),durationMinutes:60});
 departure.startPlace=structuredClone(arrival.endPlace);
 departure.visits=[];
 departure.legs=[{...departure.legs[0],fromId:'start',toId:'end',mode:'taxi',
  durationMinutes:35,departAt:null,arriveAt:null,note:'تحقق من موعد الرحلة قبل مغادرة الفندق'}];
 return claims;
}
