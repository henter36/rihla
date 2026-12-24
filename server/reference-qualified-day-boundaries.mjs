// A model may qualify literal start/end with its own day ID and a hyphen.
// Convert only that exact spelling into the existing literal vocabulary.
// All path, hotel-identity and time checks remain in the whole-plan reader.
import {stationReferenceTokens} from './reference-whole-leg-chains.mjs';

function occupiedReferences({journey,days}){
 return new Set([
  'origin',...journey.stops.map(s=>s.id),
  ...journey.travelSegments.flatMap(s=>[s.id,s.id+':from',s.id+':to',
   ...stationReferenceTokens(s.fromPlace),...stationReferenceTokens(s.toPlace)]),
  ...journey.lodging.flatMap(g=>[g.id,...g.options.map(o=>o.id)]),
  ...days.flatMap(d=>[d.id,...[...d.visits,...d.legs,...d.preliminaryOptions].map(item=>item.id)])
 ]);
}
function qualifiedAlias(day,side,occupied){
 const token=day.id+'-'+side,canonical=day.id+':'+side;
 if([token,side,canonical].some(id=>occupied.has(id)))return null;
 // A mixture of boundary vocabularies has no unambiguous meaning here.
 // Leave it to diagnostics rather than merging competing references.
 if(day.legs.some(l=>[l.fromId,l.toId].some(id=>id===side||id===canonical)))return null;
 return token;
}
function normalizeDay(day,occupied,changes){
 const start=qualifiedAlias(day,'start',occupied),end=qualifiedAlias(day,'end',occupied);
 const alias=id=>id===start?'start':id===end?'end':id;
 const legs=day.legs.map(leg=>{
  const fromId=alias(leg.fromId),toId=alias(leg.toId);
  if(fromId===leg.fromId&&toId===leg.toId)return leg;
  changes.push({dayId:day.id,legId:leg.id,fromId,toId});
  return {...leg,fromId,toId};
 });
 return {...day,legs};
}
export function normalizeQualifiedDayBoundaries(plan){
 const occupied=occupiedReferences(plan),changes=[];
 const days=plan.days.map(day=>normalizeDay(day,occupied,changes));
 return {plan:{...plan,days},changes};
}
