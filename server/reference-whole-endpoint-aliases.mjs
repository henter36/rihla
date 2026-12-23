// #603: normalize only explicit selected-lodging references at the daily
// boundary. Today's binding explains the evening; the previous consecutive
// night at the same stop explains the morning, including checkout day.
// Never infer a location, create a transfer, alter timing or choose a hotel.
import {normalizeReferenceEndpoints} from './reference-endpoint-aliases.mjs';
import {selectedWholeHotels} from './reference-whole-journey-diagnostics.mjs';

const DAY=86400000;
const label=value=>typeof value==='string'&&value.trim().length>0;
function matchingPlace(place,option){
 if(!place||!option)return false;
 return label(place.name)&&label(option.name)&&place.name.trim()===option.name.trim()&&
  (!label(place.address)||!label(option.address)||place.address.trim()===option.address.trim());
}
function sameStop(journey,previous,day){
 const from=journey.dayBindings.filter(b=>b.dayId===previous.id);
 const to=journey.dayBindings.filter(b=>b.dayId===day.id);
 return from.length===1&&to.length===1&&from[0].stopId===to[0].stopId;
}
function morningHotel(journey,previous,day,hotels){
 if(!previous||Date.parse(day.date)-Date.parse(previous.date)!==DAY||!sameStop(journey,previous,day))return null;
 return hotels.get(previous.id)??null;
}
function boundaryIds(journey,day,previous,hotels,options){
 const morning=morningHotel(journey,previous,day,hotels),evening=hotels.get(day.id);
 return {morning:matchingPlace(day.startPlace,options.get(morning))?morning:null,
  evening:matchingPlace(day.endPlace,options.get(evening))?evening:null};
}
function startAlias(day,hotel){
 const first=day.legs[0],canonical=day.id+':start';
 return hotel&&first&&first.fromId===hotel&&first.toId===day.visits[0]?.id&&
  day.legs.filter(l=>l.fromId===hotel).length===1&&
  !day.legs.some(l=>l.fromId==='start'||l.fromId===canonical);
}
function arrivalViaHotel(day,hotel){
 const [first,second]=day.legs;
 return first&&second&&first.toId===hotel&&['start',day.id+':start'].includes(first.fromId)&&
  second.fromId===hotel&&second.toId===day.visits[0]?.id;
}
function endAlias(day,hotel){
 const last=day.legs.at(-1),canonical=day.id+':end';
 if(!hotel||!last||last.toId!==hotel||last.fromId!==day.visits.at(-1)?.id||
  day.legs.some(l=>l.toId==='end'||l.toId===canonical))return false;
 const inbound=day.legs.filter(l=>l.toId===hotel);
 // A distinct inbound leg at arrival may visit the same hotel. It is
 // retained and must pass the existing hotel-chain diagnostics.
 return inbound.length===1||(inbound.length===2&&arrivalViaHotel(day,hotel));
}
function normalizeBoundary(day,{morning,evening}){
 if(!day.visits.length)return {day,changes:[]};
 const start=startAlias(day,morning),end=endAlias(day,evening),changes=[];
 const legs=day.legs.map((leg,i)=>{
  const fromId=start&&i===0?day.id+':start':leg.fromId;
  const toId=end&&i===day.legs.length-1?day.id+':end':leg.toId;
  if(fromId===leg.fromId&&toId===leg.toId)return leg;
  changes.push({dayId:day.id,legId:leg.id,fromId,toId});
  return {...leg,fromId,toId};
 });
 return {day:{...day,legs},changes};
}
export function normalizeWholeReferenceEndpoints(plan){
 const {journey}=plan,hotels=selectedWholeHotels(journey,plan.days);
 const options=new Map(journey.lodging.flatMap(g=>g.options.map(o=>[o.id,o])));
 const changes=[];
 const days=plan.days.map((day,i)=>{
  const result=normalizeBoundary(day,boundaryIds(journey,day,plan.days[i-1],hotels,options));
  changes.push(...result.changes);return result.day;
 });
 const normalized=normalizeReferenceEndpoints({...plan,days},hotels);
 return {plan:normalized.plan,changes:[...changes,...normalized.changes]};
}
