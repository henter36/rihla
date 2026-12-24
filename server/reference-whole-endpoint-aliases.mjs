// #603: normalize only explicit selected-lodging references at the daily
// boundary. Today's binding explains the evening; the previous consecutive
// night at the same stop explains the morning, including checkout day.
// Never infer a location, create a transfer, alter timing or choose a hotel.
import {normalizeReferenceEndpoints} from './reference-endpoint-aliases.mjs';
import {normalizeQualifiedDayBoundaries} from './reference-qualified-day-boundaries.mjs';
import {selectedWholeHotels,wholeHotelChainIds,previousWholeHotel,wholeExcursionValidations,wholeExcursionStationAliasList,wholeExcursionAwayBoundaryAliases} from './reference-whole-journey-diagnostics.mjs';
import {partitionReferenceHotelChain,stationReferenceTokens} from './reference-whole-leg-chains.mjs';
import {inspectPartialReferenceSchedule} from './reference-plan-schedule-diagnostics.mjs';
import {matchingGeneralHotel} from './reference-general-place-identity.mjs';

const label=value=>typeof value==='string'&&value.trim().length>0;
function matchingPlace(place,option,general=false){
 if(!place||!option)return false;
 if(general&&matchingGeneralHotel(place,option))return true;
 return label(place.name)&&label(option.name)&&place.name.trim()===option.name.trim()&&
  (!label(place.address)||!label(option.address)||place.address.trim()===option.address.trim());
}
function boundaryIds(journey,day,previous,hotels,options,legacyCal07,allDays){
 const morning=previousWholeHotel(journey,previous,day,hotels,{legacyCal07,allDays}),evening=hotels.get(day.id);
 return {morning:matchingPlace(day.startPlace,options.get(morning),journey.generalTopology)?morning:null,
  evening:matchingPlace(day.endPlace,options.get(evening),journey.generalTopology)?evening:null};
}
function positionalAlias(day,hotel,side,leg,endpoint){
 const canonical=day.id+':'+side;
 return hotel&&leg&&leg[endpoint]===hotel&&leg.fromId!==leg.toId&&
  !day.legs.some(l=>l[endpoint]===side||l[endpoint]===canonical);
}
// An incomplete path is never eligible for save. Only a strictly ordered
// subset of the direct anchor edges can be diagnosed as missing transfers
// without also blaming unambiguous hotel aliases on its surviving edges.
function missingDirectEdges(day){
 const anchors=[day.id+':start',...day.visits.map(v=>v.id),day.id+':end'];
 let next=0;
 for(const leg of day.legs){
  const index=anchors.indexOf(leg.fromId);
  if(index<next||anchors[index+1]!==leg.toId)return false;
  next=index+1;
 }
 return day.legs.length<anchors.length-1;
}
function missingOnly(day){
 if(!missingDirectEdges(day))return false;
 const issues=inspectPartialReferenceSchedule({days:[day]});
 return issues.length>0&&issues.every(item=>item.code==='LEG_MISSING');
}
function normalizeBoundary(day,{morning,evening},hotels,eligible,legacyIncompleteBoundaries){
 // Positions, not the total number of hotel references, distinguish the
 // day's boundary from independent occurrences of the same chosen hotel.
 const start=positionalAlias(day,morning,'start',day.legs[0],'fromId');
 const end=positionalAlias(day,evening,'end',day.legs.at(-1),'toId');
 if(!start&&!end)return {day,changes:[]};
 const changes=[];
 const legs=day.legs.map((leg,i)=>{
  const fromId=start&&i===0?day.id+':start':leg.fromId;
  const toId=end&&i===day.legs.length-1?day.id+':end':leg.toId;
  if(fromId===leg.fromId&&toId===leg.toId)return leg;
  changes.push({dayId:day.id,legId:leg.id,fromId,toId});
  return {...leg,fromId,toId};
 });
 const candidate={...day,legs};
 // Validate the entire path with any ordinary literal boundary aliases
 // resolved; an incomplete chain can only normalize sound direct edges
 // for an accurate review-only missing-transfer diagnosis.
 const ordinary=normalizeReferenceEndpoints({days:[candidate]},hotels).plan.days[0];
 const trial=normalizeChainBoundary(ordinary,eligible).day;
 if(!partitionReferenceHotelChain(trial,eligible)&&(legacyIncompleteBoundaries||!missingOnly(trial)))return {day,changes:[]};
 return {day:candidate,changes};
}
function normalizeChainBoundary(day,eligible){
 const ids=new Set([...day.visits,...day.legs,...day.preliminaryOptions].map(item=>item.id));
 const start=day.id+':start',end=day.id+':end',first=day.legs[0],last=day.legs.at(-1);
 const canStart=first?.fromId==='start'&&eligible.has(first.toId)&&!ids.has('start')&&!ids.has(start)&&
  day.legs.filter(l=>l.fromId==='start').length===1&&!day.legs.some(l=>l.fromId===start);
 const canEnd=last?.toId==='end'&&eligible.has(last.fromId)&&!ids.has('end')&&!ids.has(end)&&
  day.legs.filter(l=>l.toId==='end').length===1&&!day.legs.some(l=>l.toId===end);
 if(!canStart&&!canEnd)return {day,changes:[]};
 const changes=[];
 const legs=day.legs.map((leg,i)=>{
  const fromId=canStart&&i===0?start:leg.fromId,toId=canEnd&&i===day.legs.length-1?end:leg.toId;
  if(fromId===leg.fromId&&toId===leg.toId)return leg;
  changes.push({dayId:day.id,legId:leg.id,fromId,toId});
  return {...leg,fromId,toId};
 });
 const candidate={...day,legs};
 if(!partitionReferenceHotelChain(candidate,eligible)||
  inspectPartialReferenceSchedule({days:[candidate]},null,null,{chainHotels:new Map([[day.id,eligible]])}).length)return {day,changes:[]};
 return {day:candidate,changes};
}
// The raw V3 local "start" can be reused for a real intermediate return
// to the previous night's selected hotel. The first departure is still
// the day boundary. Resolve exactly one connected return pair, not an
// arbitrary repeated endpoint or a new stop.
function startReturnPosition(day){
 const start=day.id+':start',ids=new Set([...day.visits,...day.legs,...day.preliminaryOptions].map(item=>item.id));
 if(day.legs[0]?.fromId!=='start'||day.legs[0]?.toId!==day.visits[0]?.id||
  !day.visits.length||ids.has('start')||ids.has(start)||
  day.legs.some(l=>l.fromId===start||l.toId===start))return null;
 const arrivals=day.legs.flatMap((l,i)=>l.toId==='start'?[i]:[]);
 const departures=day.legs.flatMap((l,i)=>l.fromId==='start'?[i]:[]);
 if(arrivals.length!==1||departures.length!==2||arrivals[0]===0||departures[1]!==arrivals[0]+1)return null;
 return arrivals[0];
}
function exactHotelAnchor(place,option){
 return matchingPlace(place,option)&&(place.address??'').trim()===(option.address??'').trim();
}
function normalizeStartReturn(day,hotel,hotels,eligible,options,reserved){
 if(!hotel||reserved.has(hotel)||!eligible.has(hotel)||!exactHotelAnchor(day.startPlace,options.get(hotel))||
  [...options.values()].filter(option=>exactHotelAnchor(day.startPlace,option)).length!==1)return null;
 const position=startReturnPosition(day);
 if(position===null)return null;
 const changes=[],legs=day.legs.map((leg,i)=>{
  const fromId=i===position+1?hotel:leg.fromId,toId=i===position?hotel:leg.toId;
  if(fromId===leg.fromId&&toId===leg.toId)return leg;
  changes.push({dayId:day.id,legId:leg.id,fromId,toId});
  return {...leg,fromId,toId};
 });
 const ordinary=normalizeReferenceEndpoints({days:[{...day,legs}]},hotels);
 const final=normalizeChainBoundary(ordinary.plan.days[0],eligible);
 if(!partitionReferenceHotelChain(final.day,eligible)||
  inspectPartialReferenceSchedule({days:[final.day]},null,null,{chainHotels:new Map([[day.id,eligible]])}).length)return null;
 return {day:final.day,changes:[...changes,...ordinary.changes,...final.changes]};
}
function normalizeWholeBoundaries(plan,{legacyIncompleteBoundaries=false,legacyCal07=false}={}){
 const {journey}=plan,hotels=selectedWholeHotels(journey,plan.days,{legacyCal07});
 const options=new Map(journey.lodging.flatMap(g=>g.options.map(o=>[o.id,o])));
 const reserved=new Set(['origin',...journey.travelSegments.flatMap(s=>[
  s.id+':from',s.id+':to',...stationReferenceTokens(s.fromPlace),...stationReferenceTokens(s.toPlace)
 ])]);
 const changes=[],chains=wholeHotelChainIds(journey,plan.days,hotels,{legacyCal07});
 const excursions=legacyCal07?[]:wholeExcursionValidations(journey,plan.days);
 const awayAliases=legacyCal07?[]:wholeExcursionAwayBoundaryAliases(journey,plan.days);
 const days=plan.days.map((day,i)=>{
  const bounds=boundaryIds(journey,day,plan.days[i-1],hotels,options,legacyCal07,plan.days);
  const excursion=excursions.find(item=>item.day.id===day.id);
  const eligible=chains.get(day.id);
  if(excursion!=null&&excursion.day.id===day.id&&new Set(excursion.day.legs.map(l=>l.id)).size===excursion.day.legs.length){
   // Only the validator sees the two main segments as path edges. Remove
   // them again immediately; the returned daily legs retain their identity.
   for(const id of excursion.anchors)eligible.add(id);
   const result=normalizeBoundary(excursion.day,bounds,hotels,eligible,legacyIncompleteBoundaries);
   const normal=normalizeReferenceEndpoints({days:[result.day]},hotels);
   const final=normalizeChainBoundary(normal.plan.days[0],eligible);
   const original=new Set(day.legs.map(l=>l.id));
   changes.push(...[...result.changes,...normal.changes,...final.changes].filter(c=>original.has(c.legId)));
   return {...day,legs:final.day.legs.filter(l=>original.has(l.id))};
  }
  const away=awayAliases.find(item=>item.day.id===day.id);
  if(away){
   const normal=normalizeReferenceEndpoints({days:[away.day]},hotels);
   const final=normalizeChainBoundary(normal.plan.days[0],eligible);
   // The whole ordered local path must connect after projection. The
   // normal schedule review still checks all times against the away window.
   if(partitionReferenceHotelChain(final.day,eligible)){
    changes.push(...away.changes,...normal.changes,...final.changes);
    return final.day;
   }
  }
  const returned=legacyCal07?null:normalizeStartReturn(day,bounds.morning,hotels,eligible,options,reserved);
  const result=returned??normalizeBoundary(day,bounds,hotels,eligible,legacyIncompleteBoundaries);
  changes.push(...result.changes);return result.day;
 });
 const normalized=normalizeReferenceEndpoints({...plan,days},hotels);
 const finalDays=normalized.plan.days.map(day=>{
  const result=normalizeChainBoundary(day,chains.get(day.id));
  changes.push(...result.changes);return result.day;
 });
 return {plan:{...normalized.plan,days:finalDays},changes:[...changes,...normalized.changes]};
}

// Raw station IDs are never promoted merely because the names contain
// matching text. The entire canonical chain (including virtual main
// segments and boundary aliases) must still pass the schedule validator.
function normalizeStationProof(plan,alias,options){
 const {journey}=plan;
 const trial={...plan,days:plan.days.map(day=>day.id===alias.day.id?alias.day:day)};
 const normalized=normalizeWholeBoundaries(trial,options);
 const days=normalized.plan.days,excursion=wholeExcursionValidations(journey,days).find(item=>item.day.id===alias.day.id);
 if(!excursion)return null;
 const eligible=wholeHotelChainIds(journey,days).get(alias.day.id);
 for(const id of excursion.anchors)eligible.add(id);
 if(inspectPartialReferenceSchedule({days:[excursion.day]},null,null,{chainHotels:new Map([[alias.day.id,eligible]])}).length)return null;
 return {plan:normalized.plan,changes:[...alias.changes,...normalized.changes]};
}
export function normalizeWholeReferenceEndpoints(plan,options={}){
 // Historical replay must reproduce the original unmodified reference
 // vocabulary, diagnostics and report metrics exactly.
 const qualified=options.legacyCal07||options.legacyQualifiedBoundaries?{plan,changes:[]}:normalizeQualifiedDayBoundaries(plan);
 const candidate=qualified.plan;
 const aliases=options.legacyCal07?[]:wholeExcursionStationAliasList(candidate.journey,candidate.days);
 if(!candidate.journey.generalTopology){
  const normalized=(aliases[0]&&normalizeStationProof(candidate,aliases[0],options))||normalizeWholeBoundaries(candidate,options);
  return {...normalized,changes:[...qualified.changes,...normalized.changes]};
 }
 let planWithAliases=candidate;const changes=[...qualified.changes];
 for(const alias of aliases){
  const accepted=normalizeStationProof(planWithAliases,alias,options);
  if(accepted){planWithAliases=accepted.plan;changes.push(...accepted.changes)}
 }
 const normalized=normalizeWholeBoundaries(planWithAliases,options);
 return {...normalized,changes:[...changes,...normalized.changes]};
}
