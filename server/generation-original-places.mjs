// #401: project existing research evidence onto the scheduled station.
// No provider search, route estimate, entrance verification or new storage.
import {geographicPoints} from './research-geography.mjs';
import {coordinates} from './routing-point.mjs';
import {registeredPlaceLanguage} from './place-search-language.mjs';
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
function sourceUrl(raw){
 try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash?u.href:null}catch{return null}
}
const addressKeys={streetAddress:['street',300],postalCode:['postalCode',40],city:['city',120],region:['region',120],country:['country',120]};
function publishedAddress(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const address=Object.fromEntries(Object.entries(addressKeys).map(([key,[from,max]])=>{
  const value=raw[from];
  return [key,typeof value==='string'&&value.trim()&&value.trim().length<=max?value.trim():null];
 }));
 return Object.values(address).some(Boolean)?address:null;
}
function addressConflict(observations){
 return Object.keys(addressKeys).some(key=>new Set(observations.map(o=>norm(o.address?.[key])).filter(Boolean)).size>1);
}
function addressCount(o){return Object.values(o.address??{}).filter(Boolean).length;}
function originalObservation(record,point,registry){
 const identity=record.identity;
 if(!identity||identity.activityId!==record.id||norm(identity.venueName)!==norm(record.place)||identity.locationStatus==='ambiguous'||identity.issues?.some(i=>['VENUE_POINT_CONFLICT','VENUE_LOCALITY_CONFLICT'].includes(i)))return null;
 const observations=[];
 for(const o of identity.venueObservations??[]){
  if(norm(o.name)!==norm(record.place))continue;
  const eligibleSources=(o.sources??[]).map(s=>sourceUrl(s.url)).filter(Boolean);
  const sourceRef=eligibleSources.find(url=>registeredPlaceLanguage(registry,url))??eligibleSources[0];
  if(!sourceRef)continue;
  const publishedPoint=o.pointKind==='published_location_not_verified_entrance'?coordinates(o.point):null;
  observations.push({sourceRef,address:publishedAddress(o.address),point:publishedPoint});
 }
 if(addressConflict(observations))return null;
 // Preserve the published point when available. Do not combine address
 // components from separate observations into an invented source record.
 const located=point?observations.filter(o=>JSON.stringify(o.point)===JSON.stringify(point)):[];
 // A point from an ineligible source must not suppress a separate eligible address.
 // If an eligible point disagrees with the verified point, do not bypass that conflict.
 if(!located.length&&observations.some(o=>o.point))return null;
 const eligible=located.length?located:observations.filter(o=>!o.point&&o.address);
 return eligible.toSorted((a,b)=>addressCount(b)-addressCount(a))[0]??null;
}
export function draftOriginalPlaces(preview,records,registry=null){
 const points=geographicPoints(records),byId=new Map(records.map(r=>[r.id,r])),prepared=[];
 for(const day of preview.model.days){
  for(const item of day.items.filter(i=>i.kind==='activity')){
   const record=byId.get(item.activityId);
   if(!record||record.sourceReview?.identityReviewRequired||record.sourceReview?.conflicts?.length||norm(record.place)!==norm(item.place)||norm(record.name)!==norm(item.title)||record.place.length>200)continue;
   const observation=originalObservation(record,points.get(item.activityId),registry);
   if(!observation)continue;
   const {sourceRef,address,point}=observation;
   prepared.push({dayId:day.id,stopId:item.id,label:item.place,savedPlaceId:null,originalPlace:{role:'activity',name:record.place,iataCode:null,address,point,source:'published_source',sourceRef,retention:'request_only',reviewRequired:true},proposedPlace:null,alternatives:[]});
  }
 }
 return prepared;
}
export function attachDraftOriginalPlaces(template,prepared){
 const index=new Map(prepared.map(p=>[JSON.stringify([p.dayId,p.stopId,p.label]),p]));
 return {...template,days:template.days.map(day=>({...day,stops:day.stops.map(stop=>{
  const source=index.get(JSON.stringify([day.dayId,stop.id,stop.label]));
  if(stop.savedPlaceId||stop.requiredPlaceId){return {...stop,searchOutcome:'saved'}}
  return source?{...stop,originalPlace:source.originalPlace,proposedPlace:source.proposedPlace,alternatives:source.alternatives,...(source.searchOutcome?{searchOutcome:source.searchOutcome}:{})}:stop;
 })}))};
}
