// Compatibility with the observed reference-model endpoint vocabulary.
// Only an unambiguous day-local alias at an expected boundary can change.
// Do not repair arbitrary leg links, timing, locations or itinerary order.
function normalizeDay(day){
 const ids=new Set([...day.visits,...day.legs,...day.preliminaryOptions].map(item=>item.id));
 const start=day.id+':start',end=day.id+':end';
 const first=day.visits[0]?.id??end,last=day.visits.at(-1)?.id??start;
 const canStart=!ids.has('start')&&!ids.has(start)&&!day.legs.some(leg=>leg.fromId===start)&&
  day.legs.filter(leg=>leg.fromId==='start').length===1;
 const canEnd=!ids.has('end')&&!ids.has(end)&&!day.legs.some(leg=>leg.toId===end)&&
  day.legs.filter(leg=>leg.toId==='end').length===1;
 const changes=[];
 const legs=day.legs.map(leg=>{
  let {fromId,toId}=leg;
  const expectedTo=first===end&&canEnd?'end':first;
  if(canStart&&fromId==='start'&&(toId===first||toId===expectedTo)){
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
export function normalizeReferenceEndpoints(plan){
 const days=[],changes=[];
 for(const day of plan.days){
  const result=normalizeDay(day);
  days.push(result.day);changes.push(...result.changes);
 }
 return {plan:{...plan,days},changes};
}
