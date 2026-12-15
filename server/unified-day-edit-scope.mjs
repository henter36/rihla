// Offline fixture only. Check the supplied days, never generate routes or place visits.
import {isDeepStrictEqual as equal} from 'node:util';

function check(ok,code='DAY_EDIT_SCOPE'){
 if(!ok)throw Object.assign(new Error(code),{code});
}
function one(list,id){
 check(Array.isArray(list)&&list.every(item=>item&&typeof item==='object'));
 const found=list.filter(item=>item.id===id);
 check(found.length===1);
 return found[0];
}
function localMinute(timestamp,day){
 check(typeof timestamp==='string','DAY_EDIT_TIME');
 const time=new Date(timestamp);
 check(Number.isFinite(time.getTime())&&time.getUTCSeconds()===0&&time.getUTCMilliseconds()===0,'DAY_EDIT_TIME');
 const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:day.zone,year:'numeric',month:'2-digit',
  day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const parts=Object.fromEntries(formatter.formatToParts(time).map(p=>[p.type,p.value]));
 check([parts.year,parts.month,parts.day].join('-')===day.date,'DAY_EDIT_TIME');
 check(timestamp.startsWith(day.date+'T'+parts.hour+':'+parts.minute+':'),'DAY_EDIT_TIME');
 return Number(parts.hour)*60+Number(parts.minute);
}
function legTime(day,leg,previous,next){
 const departure=localMinute(leg.departAt,day);
 const arrival=localMinute(leg.arriveAt,day);
 const duration=(Date.parse(leg.arriveAt)-Date.parse(leg.departAt))/60000;
 check(departure>=previous&&arrival<=next&&duration>=0&&duration===leg.durationMinutes&&
  arrival-departure===duration,'DAY_EDIT_TIME');
}
function route(day,original,changed){
 check(Array.isArray(day.legs)&&day.legs.every(l=>l&&Array.isArray(l.alternatives)));
 const ids=[day.id+':start',...day.visits.map(v=>v.id),day.id+':end'];
 check(new Set(ids).size===ids.length&&day.legs.length===ids.length-1);
 check(new Set(day.legs.map(l=>l.id)).size===day.legs.length);
 for(const [i,leg] of day.legs.entries()){
  check(leg.fromId===ids[i]&&leg.toId===ids[i+1]);
  const prev=day.visits[i-1],next=day.visits[i];
  legTime(day,leg,prev?prev.start+prev.durationMinutes:day.start,next?next.start:day.end);
  if(changed.has(leg.fromId)||changed.has(leg.toId)){
   // Only unverified estimates with no new pricing or source claims in this fixture.
   check(equal(leg.duration,{basis:'model_estimate',verification:'unchecked',checkedAt:null,sourceIds:[]})&&
    leg.cost===null&&leg.note===null&&leg.alternatives.length===0&&
    equal(leg.costEvidence,{basis:'unknown',verification:'unchecked',checkedAt:null,sourceIds:[]}));
  }else check(equal(leg,one(original.legs,leg.id)));
 }
}
function validateWish(visit,wish,day){
 check(wish&&wish.date===day.date&&wish.city===day.city&&wish.zone===day.zone,'DAY_EDIT_WISH');
 check(Number.isInteger(wish.earliest)&&Number.isInteger(wish.latest)&&
  visit.start>=wish.earliest&&visit.start+visit.durationMinutes<=wish.latest,'DAY_EDIT_TIME');
 check(visit.kind==='place'&&visit.protectedActivityId===null&&
  equal(visit,{...wish.visit,start:visit.start}),'DAY_EDIT_WISH');
 check((visit.openingStart===null||visit.start>=visit.openingStart)&&
  (visit.openingEnd===null||visit.start+visit.durationMinutes<=visit.openingEnd),'DAY_EDIT_TIME');
}
function wishDay(days,input,proposed,wish){
 const original=one(days,input.dayId);
 check(wish&&wish.visit&&proposed.length===1,'DAY_EDIT_WISH');
 const day=one(proposed,input.dayId);
 const addition=one(day.visits,wish.visit.id);
 validateWish(addition,wish,original);
 check(!days.some(d=>d.visits.some(v=>v.id===addition.id)),'DAY_EDIT_WISH');
 const expected=structuredClone(original);
 if(input.change.kind==='replace'){
  const removed=one(expected.visits,input.change.visitId);
  check(removed.protectedActivityId===null&&removed.kind==='place','DAY_EDIT_PROTECTED');
  expected.visits[expected.visits.indexOf(removed)]=addition;
 }else{
  expected.visits.splice(day.visits.indexOf(addition),0,addition);
  if(!original.visits.length)expected.freeTimeNote=null;
 }
 check(equal(day,{...expected,legs:day.legs}));
 route(day,original,new Set([addition.id]));
}
function asPlace({name,address,identity,location}){
 return {name,address,identity,location};
}
function boundaries(group,days,from,to){
 const changes=new Map();
 for(const night of group.nights){
  const i=days.findIndex(d=>d.date===night);
  check(i>=0&&equal(days[i].endPlace,from));
  const end=days[i];
  changes.set(end.id,{...changes.get(end.id),endPlace:to});
  const start=days[i+1];
  if(start&&equal(start.startPlace,from)){
   changes.set(start.id,{...changes.get(start.id),startPlace:to});
  }
 }
 return changes;
}
function lodging(plan,input,proposed){
 const group=one(plan.lodging,input.change.lodgingGroupId);
 const before=one(group.options,group.chosenOptionId);
 const after=one(group.options,input.change.optionId);
 check(group.selection==='proposed'&&[before,after].every(o=>
  o.bookingStatus==='proposal_only'&&o.protectedBookingId===null),'DAY_EDIT_PROTECTED');
 check(before.id!==after.id&&!equal(asPlace(before),asPlace(after)));
 const days=plan.referencePlan.days;
 const map=boundaries(group,days,asPlace(before),asPlace(after));
 check(map.has(input.dayId)&&map.size===proposed.length);
 for(const [id,places] of map){
  const original=one(days,id),day=one(proposed,id);
  check(equal(day,{...original,...places,legs:day.legs}));
  const changed=new Set();
  if(places.startPlace)changed.add(id+':start');
  if(places.endPlace)changed.add(id+':end');
  if(day.visits.length||day.legs.length)route(day,original,changed);
  else check(equal(day.startPlace,day.endPlace));
 }
 group.chosenOptionId=after.id;
 return {groupId:group.id,before,after};
}
function travel(day){
 return day.legs.reduce((total,l)=>total+l.durationMinutes,0);
}
export function applyScopedFixture(plan,input,proposed,wish){
 const days=(plan.referencePlan??plan).days;
 check(Array.isArray(proposed)&&proposed.length>0);
 let stay=null;
 if(input.change.kind==='change_lodging'){
  check(plan.referencePlan&&Array.isArray(plan.lodging));
  stay=lodging(plan,input,proposed);
 }else wishDay(days,input,proposed,wish);
 let travelMinutesDelta=0;
 for(const day of proposed){
  const original=one(days,day.id);
  travelMinutesDelta+=travel(day)-travel(original);
  Object.assign(original,structuredClone(day));
 }
 return {stay,travelMinutesDelta};
}
