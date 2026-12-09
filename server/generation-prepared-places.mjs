// Request-local preparation; never serialize provider names/addresses or
// trigger a lookup on read, restore, or route template. One call per query.
import {prepareStopPlaces} from './stop-place-preparation.mjs';
import {accessPointIndex} from './generation-published-access.mjs';
const stationKey=p=>JSON.stringify([p.dayId,p.stopId,p.label]);
function evidenceKey(e){
 if(!e)return null;
 return JSON.stringify([e.role,e.name,e.iataCode,e.source,e.sourceRef,e.retention,e.address?.streetAddress,e.address?.postalCode,e.address?.city,e.address?.region,e.address?.country,e.point?.latitude,e.point?.longitude,e.reviewRequired]);
}
function projectPreparedPlaces(preview,original,prepared,includeOriginal){
 const byKey=new Map(prepared.map(p=>[stationKey(p),p])),byOriginal=new Map(original.map(p=>[stationKey(p),p]));
 const rows=[];
 for(const day of preview.model.days){
  const stations=[{id:'$start',place:day.startPlace},...day.items.filter(i=>i.kind==='activity'||i.kind==='booking'),{id:'$end',place:day.endPlace}];
  for(const item of stations){
   const key=stationKey({dayId:day.id,stopId:item.id,label:item.place});
   const prior=byKey.get(key),source=byOriginal.get(key);
   if(prior&&evidenceKey(prior.originalPlace)===evidenceKey(source?.originalPlace))rows.push(prior);
   else if(includeOriginal&&source)rows.push(source);
  }
 }
 return rows;
}
export function currentPreparedPlaces(preview,original,prepared=[]){
 return projectPreparedPlaces(preview,original,prepared,true).map(row=>{
  const projected={...row};
  delete projected.searchOutcome;
  return projected;
 });
}
// Only attempted stations belong to the request-local search memory. Original
// evidence alone is not a record of a search, including after an edit.
export function retainedPreparedPlaces(preview,original,prepared=[]){
 return projectPreparedPlaces(preview,original,prepared,false);
}
export async function prepareGeneratedPlaces(preview,original,{search,env,fetcher,accessPoints=[],prior=[],reads=new Map(),registry=null,signal}){
 const stations=preview.model.days.flatMap(day=>[
  {dayId:day.id,stopId:'$start',label:day.startPlace},
  ...day.items.filter(i=>i.kind==='activity'||i.kind==='booking').map(i=>({dayId:day.id,stopId:i.id,label:i.place})),
  {dayId:day.id,stopId:'$end',label:day.endPlace}
 ]);
 const evidence=original.map(p=>({dayId:p.dayId,stopId:p.stopId,label:p.label,evidence:p.originalPlace}));
 const known=accessPointIndex(accessPoints);
 const retained=retainedPreparedPlaces(preview,original,prior).filter(p=>!known.has(stationKey(p)));
 const attempted=new Set(retained.map(p=>stationKey(p)));
 const missing=stations.filter(s=>!known.has(stationKey(s))&&!attempted.has(stationKey(s)));
 const result=await prepareStopPlaces({stations:missing,evidence,destination:preview.trip.destination},{search,env,fetcher,reads,registry,signal});
 return {stations:[...retained,...result.stations],providerRequests:result.providerRequests};
}

// A provider match is a proposed endpoint for preview only. Never promote
// uncertain alternatives, even when the name matches another station.
// Reuse the exact route template; the ordinary review still validates its
// revision, time windows, overnight dependencies and provider budget.
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
function proposedId(stop){
 if(validId(stop.requiredPlaceId))return stop.requiredPlaceId;
 if(validId(stop.savedPlaceId))return stop.savedPlaceId;
 const p=stop.proposedPlace;
 return p?.match==='matched'&&p.source==='provider_candidate'&&validId(p.placeId)?p.placeId:null;
}
export function preparedRouteSelection(template,accessPoints=[]){
 const known=accessPointIndex(accessPoints),missing=[],days=[];
 for(const day of template.days){
  const stops=day.stops.map(stop=>{
   const placeId=proposedId(stop);
   const point=known.get(stationKey({dayId:day.dayId,stopId:stop.id,label:stop.label}));
   if(!placeId&&point)return {id:stop.id,label:stop.label,point,confirmed:true};
   if(!placeId)missing.push({dayId:day.dayId,stopId:stop.id,label:stop.label});
   return {id:stop.id,label:stop.label,placeId:placeId??'',confirmed:!!placeId};
  });
  days.push({dayId:day.dayId,date:day.date,zone:day.zone,stops,legs:structuredClone(day.legs)});
 }
 if(missing.length)return {selection:null,missing};
 return {selection:{tripId:template.tripId,baseRevision:template.baseRevision,fingerprint:template.fingerprint,days},missing};
}
