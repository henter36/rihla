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
function route(day,original,affected){
 check(Array.isArray(day.legs)&&day.legs.every(l=>l&&Array.isArray(l.alternatives)));
 const ids=[day.id+':start',...day.visits.map(v=>v.id),day.id+':end'];
 check(new Set(ids).size===ids.length&&day.legs.length===ids.length-1);
 check(new Set(day.legs.map(l=>l.id)).size===day.legs.length);
 for(const [i,leg] of day.legs.entries()){
  check(leg.fromId===ids[i]&&leg.toId===ids[i+1]);
  const prev=day.visits[i-1],next=day.visits[i];
  legTime(day,leg,prev?prev.start+prev.durationMinutes:day.start,next?next.start:day.end);
  if(affected(leg,i)){
   // Only unverified estimates with no new pricing or source claims in this fixture.
   check(equal(leg.duration,{basis:'model_estimate',verification:'unchecked',checkedAt:null,sourceIds:[]})&&
    leg.cost===null&&leg.note===null&&leg.alternatives.length===0&&
    equal(leg.costEvidence,{basis:'unknown',verification:'unchecked',checkedAt:null,sourceIds:[]}));
  }else check(equal(leg,one(original.legs,leg.id)));
 }
}
export function wishScope(days,input,wish){
 const day=one(days,input.dayId);
 check(wish&&wish.visit,'DAY_EDIT_WISH');
 check(wish.visit.kind==='place'&&wish.visit.protectedActivityId===null,'DAY_EDIT_WISH');
 check(!days.some(d=>d.visits.some(v=>v.id===wish.visit.id)),'DAY_EDIT_WISH');
 check(wish.date===day.date&&wish.city===day.city&&wish.zone===day.zone,'DAY_EDIT_WISH');
 const {earliest,latest,visit}=wish;
 check(Number.isInteger(earliest)&&Number.isInteger(latest)&&Number.isInteger(visit.durationMinutes)&&
  visit.durationMinutes>0&&Math.max(earliest,day.start,visit.openingStart??day.start)+visit.durationMinutes<=
  Math.min(latest,day.end,visit.openingEnd??day.end),'DAY_EDIT_TIME');
 return day;
}
function validateWish(visit,wish){
 check(visit.start>=wish.earliest&&visit.start+visit.durationMinutes<=wish.latest,'DAY_EDIT_TIME');
 check(visit.kind==='place'&&visit.protectedActivityId===null&&
  equal(visit,{...wish.visit,start:visit.start}),'DAY_EDIT_WISH');
 check((visit.openingStart===null||visit.start>=visit.openingStart)&&
  (visit.openingEnd===null||visit.start+visit.durationMinutes<=visit.openingEnd),'DAY_EDIT_TIME');
}
function wishDay(days,input,proposed,wish){
 const original=wishScope(days,input,wish);
 check(proposed.length===1,'DAY_EDIT_WISH');
 const day=one(proposed,input.dayId);
 const addition=one(day.visits,wish.visit.id);
 validateWish(addition,wish);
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
 route(day,original,l=>l.fromId===addition.id||l.toId===addition.id);
}
function removal(original,day,index){
 const visits=original.visits.toSpliced(index,1);
 if(visits.length){
  check(equal(day,{...original,visits,legs:day.legs}));
 }else{
  check(typeof day.freeTimeNote==='string'&&day.freeTimeNote.trim().length>0);
  check(equal(day,{...original,visits,legs:day.legs,freeTimeNote:day.freeTimeNote}));
  if(equal(day.startPlace,day.endPlace)){
   check(equal(day.legs,[]));
   return;
  }
 }
 // Only the arc crossing the removed stop can change, even when it links the two boundaries.
 route(day,original,(_,i)=>i===index);
 check(day.legs[index].durationMinutes>0,'DAY_EDIT_TIME');
}
function conditionalVisit(visit,original){
 const unknown={basis:'unknown',verification:'unchecked',checkedAt:null,sourceIds:[]};
 check(typeof visit.title==='string'&&visit.title.trim()&&visit.title.trim()!==original.title.trim());
 check(typeof visit.place?.name==='string'&&visit.place.name.trim()&&
  visit.place.name.trim()!==original.place.name.trim());
 check(equal(visit,{
  id:visit.id,title:visit.title,kind:'place',protectedActivityId:null,
  place:{name:visit.place.name,address:null,identity:unknown,location:unknown},
  start:visit.start,durationMinutes:visit.durationMinutes,duration:{...unknown,basis:'model_estimate'},
  dateEvidence:unknown,hours:unknown,openingStart:null,openingEnd:null,readiness:'conditional',
  note:null,price:null,priceEvidence:unknown,availability:'unknown',availabilityEvidence:unknown,summary:null
 }),'DAY_EDIT_EVIDENCE');
 check(Number.isInteger(visit.start)&&Number.isInteger(visit.durationMinutes)&&visit.durationMinutes>0,'DAY_EDIT_TIME');
}
function alternative(days,original,day,index){
 check(Array.isArray(day.visits)&&day.visits[index]);
 const visit=day.visits[index];
 check(!days.some(d=>d.visits.some(v=>v.id===visit.id)));
 conditionalVisit(visit,original.visits[index]);
 check(equal(day,{...original,visits:original.visits.with(index,visit),legs:day.legs}));
 route(day,original,(_,i)=>i===index||i===index+1);
 check(day.legs[index].durationMinutes>0&&day.legs[index+1].durationMinutes>0,'DAY_EDIT_TIME');
}
export function editableStop(plan,input){
 const original=one((plan.referencePlan??plan).days,input.dayId);
 const visit=one(original.visits,input.change.visitId);
 check(visit.kind==='place'&&visit.protectedActivityId===null,'DAY_EDIT_PROTECTED');
 return {original,index:original.visits.indexOf(visit)};
}
function stopEdit(plan,days,input,proposed){
 check(proposed.length===1);
 const {original,index}=editableStop(plan,input);
 const day=one(proposed,input.dayId);
 if(input.change.kind==='remove')removal(original,day,index);
 else alternative(days,original,day,index);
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
export function lodgingScope(plan,input){
 check(plan.referencePlan&&Array.isArray(plan.lodging));
 const group=one(plan.lodging,input.change.lodgingGroupId);
 const before=one(group.options,group.chosenOptionId);
 const after=one(group.options,input.change.optionId);
 check(group.selection==='proposed'&&[before,after].every(o=>
  o.bookingStatus==='proposal_only'&&o.protectedBookingId===null),'DAY_EDIT_PROTECTED');
 check(before.id!==after.id&&!equal(asPlace(before),asPlace(after)));
 const days=plan.referencePlan.days;
 const map=boundaries(group,days,asPlace(before),asPlace(after));
 check(map.has(input.dayId));
 return {map,group,before,after,days};
}
function lodging(plan,input,proposed){
 const {map,group,before,after,days}=lodgingScope(plan,input);
 check(map.size===proposed.length);
 check(equal(proposed.map(d=>d?.id),days.filter(d=>map.has(d.id)).map(d=>d.id)));
 for(const [id,places] of map){
  const original=one(days,id),day=one(proposed,id);
  check(equal(day,{...original,...places,legs:day.legs}));
  const changed=new Set();
  if(places.startPlace)changed.add(id+':start');
  if(places.endPlace)changed.add(id+':end');
  if(day.visits.length||day.legs.length)route(day,original,l=>changed.has(l.fromId)||changed.has(l.toId));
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
 }else if(input.change.kind==='remove'||input.change.reason){
  stopEdit(plan,days,input,proposed);
 }else wishDay(days,input,proposed,wish);
 let travelMinutesDelta=0;
 for(const day of proposed){
  const original=one(days,day.id);
  travelMinutesDelta+=travel(day)-travel(original);
  Object.assign(original,structuredClone(day));
 }
 return {stay,travelMinutesDelta};
}
