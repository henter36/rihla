// Compatibility with the observed reference-model endpoint vocabulary.
// Only an unambiguous day-local alias at an expected boundary can change.
// Do not repair arbitrary leg links, timing, locations or itinerary order.
// The whole-journey caller supplies only a uniquely selected lodging option
// bound to this night. No new stop or visit may be inferred from the alias.
function timedLeg(leg){
 const depart=Date.parse(leg.departAt),arrive=Date.parse(leg.arriveAt);
 return Number.isFinite(depart)&&Number.isFinite(arrive)&&Number.isSafeInteger(leg.durationMinutes)&&
  leg.durationMinutes>=0&&(arrive-depart)/60000===leg.durationMinutes;
}
function partialLeg(leg){
 return Number.isSafeInteger(leg.durationMinutes)&&leg.durationMinutes>=0&&
  (leg.departAt===null||leg.arriveAt===null);
}
function compatibleHotelTimes(first,second){
 if(partialLeg(first)||partialLeg(second)){
  return (partialLeg(first)||timedLeg(first))&&(partialLeg(second)||timedLeg(second));
 }
 return timedLeg(first)&&timedLeg(second)&&Date.parse(first.arriveAt)<=Date.parse(second.departAt);
}
function hotelArrivalAlias(day,hotel){
 const [first,second]=day.legs;
 if(!hotel||!first||!second||first.fromId!=='start'||first.toId!==hotel||
  second.fromId!==hotel||second.toId!==day.visits[0]?.id)return false;
 const connected=day.legs.filter(leg=>leg.fromId===hotel||leg.toId===hotel);
 return connected.length===2&&compatibleHotelTimes(first,second);
}
function normalizeDay(day,hotel){
 const ids=new Set([...day.visits,...day.legs,...day.preliminaryOptions].map(item=>item.id));
 const start=day.id+':start',end=day.id+':end';
 const first=day.visits[0]?.id??end,last=day.visits.at(-1)?.id??start;
 const canStart=!ids.has('start')&&!ids.has(start)&&!day.legs.some(leg=>leg.fromId===start)&&
  day.legs.filter(leg=>leg.fromId==='start').length===1;
 const canEnd=!ids.has('end')&&!ids.has(end)&&!day.legs.some(leg=>leg.toId===end)&&
  day.legs.filter(leg=>leg.toId==='end').length===1;
 const viaHotel=canStart&&hotelArrivalAlias(day,hotel);
 const changes=[];
 const legs=day.legs.map(leg=>{
  let {fromId,toId}=leg;
  const expectedTo=first===end&&canEnd?'end':first;
  if(canStart&&fromId==='start'&&(toId===first||toId===expectedTo||viaHotel&&toId===hotel)){
   fromId=start;
  }
  if(canEnd&&toId==='end'&&fromId===last){
   toId=end;
  }
  if(fromId===leg.fromId&&toId===leg.toId){return leg}
  changes.push({dayId:day.id,legId:leg.id,fromId,toId});
  return {...leg,fromId,toId};
 });
 return {day:{...day,legs},changes};
}
export function normalizeReferenceEndpoints(plan,hotels){
 const days=[],changes=[];
 for(const day of plan.days){
  const result=normalizeDay(day,hotels?.get(day.id));
  days.push(result.day);changes.push(...result.changes);
 }
 return {plan:{...plan,days},changes};
}
