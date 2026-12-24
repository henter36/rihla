import {sameGeneralPlace,sameGeneralHotelBoundary} from './reference-general-place-identity.mjs';

// Ordered v2 legs are the model's path; hotel IDs identify places, not
// visits. Each occurrence belongs to its adjacent incoming/outgoing legs.
// Partition at the original day/visit anchors, without reordering or
// introducing any new subject.
export function partitionReferenceHotelChain(day,eligible){
 const anchors=[{id:day.id+':start',finish:day.start},
  ...day.visits.map(v=>({id:v.id,start:v.start,finish:v.start+v.durationMinutes})),
  {id:day.id+':end',start:day.end}];
 const gaps=[];
 let index=1,from=anchors[0].id,legs=[];
 for(const leg of day.legs){
  const next=anchors[index];
  if(!next||leg.fromId!==from||leg.fromId===leg.toId)return null;
  legs.push(leg);from=leg.toId;
  if(from===next.id){
   gaps.push({from:anchors[index-1],to:next,legs});
   index++;legs=[];
  }else if(!eligible.has(from))return null;
 }
 return index===anchors.length&&legs.length===0?gaps:null;
}

// Intercity segments remain main transport. For validation only, splice them
// between exactly matching, explicit segment endpoint references in the
// ordered daily path. The two distinct endpoint IDs cannot be inferred from
// free text or timing, or reused as visits or lodging options.
export function referenceExcursionChain(day,segments,occupied=new Set()){
 if(segments.length!==2||segments[0].id===segments[1].id)return null;
 const anchors=new Set(segments.flatMap(s=>[s.id+':from',s.id+':to']));
 if([...anchors].some(id=>occupied.has(id)||day.legs.flatMap(l=>[l.fromId,l.toId]).filter(ref=>ref===id).length!==1))return null;
 const legs=[];let next=0;
 for(const leg of day.legs){
  const prev=legs.at(-1),segment=segments[next];
  if(segment&&prev?.toId===segment.id+':from'&&leg.fromId===segment.id+':to'){
   legs.push({...segment,fromId:segment.id+':from',toId:segment.id+':to'});
   next++;
  }
  legs.push(leg);
 }
 return next===segments.length?{day:{...day,legs},anchors}:null;
}

// A main segment can itself be an edge of the daily path when its actual
// endpoint is the scheduled boundary or visit. No local connector is
// required between two explicitly identical places. Keep this V4 proof
// separate from the historical, literal endpoint vocabulary.
function provenMainEndpoint(day,id,endpoint,anchor,place,hotel){
 const count=day.legs.flatMap(l=>[l.fromId,l.toId]).filter(ref=>ref===id).length;
 if(count===1&&day.legs.some(l=>l[endpoint]===id))return id;
 return count===0&&anchor&&sameGeneralHotelBoundary(anchor.place,place,hotel)?anchor.id:null;
}
function provenMainEdge(day,segment,outward,anchors,hotels){
 if(!segment.departAt||!segment.arriveAt||segment.durationMinutes===null)return null;
 const from=segment.id+':from',to=segment.id+':to';
 const first=day.visits[0],last=day.visits.at(-1);
 const left=outward?{id:day.id+':start',place:day.startPlace}:last;
 const right=outward?first:{id:day.id+':end',place:day.endPlace};
 const fromId=provenMainEndpoint(day,from,'toId',left,segment.fromPlace,outward?hotels.start:null);
 const toId=provenMainEndpoint(day,to,'fromId',right,segment.toPlace,outward?null:hotels.end);
 if(!fromId||!toId||fromId===toId)return null;
 if(fromId===from)anchors.add(from);
 if(toId===to)anchors.add(to);
 return {...segment,fromId,toId};
}
function mergeDailyMainPath(day,main){
 const start=day.id+':start',end=day.id+':end';
 const boundary=id=>{
  if(id==='start')return start;
  return id==='end'?end:id;
 };
 const path=[];let local=0,major=0,cursor=start;
 while(local<day.legs.length||major<main.length){
  const daily=day.legs[local],segment=main[major];
  const useDaily=daily&&boundary(daily.fromId)===cursor;
  const useMain=segment&&segment.fromId===cursor;
  // Ambiguous/missing links do not authorize substituting a transfer.
  if(Boolean(useDaily)===Boolean(useMain))return null;
  const leg=useDaily?day.legs[local++]:main[major++];
  path.push(leg);cursor=boundary(leg.toId);
 }
 return cursor===end?path:null;
}
export function referenceExcursionMainBoundaryChain(day,segments,occupied,hotels={}){
 if(segments.length!==2||segments[0].id===segments[1].id)return null;
 const ids=segments.flatMap(s=>[s.id+':from',s.id+':to']);
 if(ids.some(id=>occupied.has(id)))return null;
 // A travel-only day can have the same explicit away anchor on both
 // segments. The bridge exists only in the diagnostic path, not the plan.
 const [out,back]=segments;
 if(!day.visits.length&&!day.legs.length&&[out,back].every(s=>s.departAt&&s.arriveAt&&s.durationMinutes!==null)&&
  sameGeneralHotelBoundary(day.startPlace,out.fromPlace,hotels.start)&&sameGeneralPlace(out.toPlace,back.fromPlace)&&sameGeneralHotelBoundary(back.toPlace,day.endPlace,hotels.end)){
  const anchor=out.id+':to';
  return {day:{...day,legs:[{...out,fromId:day.id+':start',toId:anchor},{...back,fromId:anchor,toId:day.id+':end'}]},anchors:new Set([anchor])};
 }
 const anchors=new Set();
 const main=segments.map((s,i)=>provenMainEdge(day,s,i===0,anchors,hotels));
 if(main.some(s=>s===null))return null;
 const legs=mergeDailyMainPath(day,main);
 return legs?{day:{...day,legs},anchors}:null;
}

// A V3 endpoint can carry its explicit local station reference as a
// terminal "(id)" in the name. Read that token literally; the display
// name, address and similarity of times are never identity evidence.
export function stationReferenceTokens(place){
 const name=place?.name;
 return typeof name==='string'?[...name.matchAll(/\(([^\s()\p{C}]+)\)/gu)].map(match=>match[1]):[];
}
function explicitStationReference(place){
 const tokens=stationReferenceTokens(place);
 if(tokens.length!==1)return null;
 const suffix='('+tokens[0]+')',name=place.name;
 return name.endsWith(suffix)&&name.slice(0,-suffix.length).trim()?tokens[0]:null;
}
function stationPair(segments,occupied){
 if(segments.length!==2||segments[0].id===segments[1].id)return null;
 const [out,back]=segments,a=explicitStationReference(out.fromPlace),b=explicitStationReference(out.toPlace);
 if(a===null||b===null||a===b||occupied.has(a)||occupied.has(b))return null;
 if(explicitStationReference(back.fromPlace)!==b||explicitStationReference(back.toPlace)!==a)return null;
 const canonical=new Set(segments.flatMap(s=>[s.id+':from',s.id+':to']));
 if(canonical.has(a)||canonical.has(b)||[...canonical].some(id=>occupied.has(id)))return null;
 return {a,b,out,back,canonical};
}
function uniqueAdjacentStationGap(legs,from,to){
 const arrivals=legs.map((leg,index)=>leg.toId===from?index:-1).filter(index=>index!==-1);
 const departures=legs.map((leg,index)=>leg.fromId===to?index:-1).filter(index=>index!==-1);
 if(arrivals.length!==1||departures.length!==1||departures[0]!==arrivals[0]+1)return null;
 return arrivals[0];
}
// Resolve all four directional occurrences together, never a subset.
// A separate full-chain check validates the resulting times and order
// before the projection uses these aliases.
export function referenceExcursionStationAliases(day,segments,occupied){
 const pair=stationPair(segments,occupied);
 if(!pair)return null;
 const {a,b,out,back,canonical}=pair;
 if(day.legs.some(leg=>canonical.has(leg.fromId)||canonical.has(leg.toId)))return null;
 const outward=uniqueAdjacentStationGap(day.legs,a,b),returning=uniqueAdjacentStationGap(day.legs,b,a);
 if(outward===null||returning===null||returning<=outward+1)return null;
 const changes=[],legs=day.legs.map((leg,index)=>{
  let {fromId,toId}=leg;
  if(index===outward)toId=out.id+':from';
  if(index===outward+1)fromId=out.id+':to';
  if(index===returning)toId=back.id+':from';
  if(index===returning+1)fromId=back.id+':to';
  if(fromId===leg.fromId&&toId===leg.toId)return leg;
  changes.push({dayId:day.id,legId:leg.id,fromId,toId});
  return {...leg,fromId,toId};
 });
 const candidate={...day,legs};
 return referenceExcursionChain(candidate,segments,occupied)?{day:candidate,changes}:null;
}
