// #401: project existing research evidence onto the scheduled station.
// No provider search, route estimate, entrance verification or new storage.
import {geographicPoints} from './research-geography.mjs';
import {coordinates} from './routing-point.mjs';
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
function sourceUrl(raw){
 try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash?u.href:null}catch{return null}
}
function observationSource(record,point){
 const observations=record.identity?.venueObservations??[];
 for(const o of observations){
  if(norm(o.name)!==norm(record.place)||o.pointKind!=='published_location_not_verified_entrance'||JSON.stringify(coordinates(o.point))!==JSON.stringify(point))continue;
  const url=(o.sources??[]).map(s=>sourceUrl(s.url)).find(Boolean);
  if(url)return url;
 }
 return null;
}
export function draftOriginalPlaces(preview,records){
 const points=geographicPoints(records),byId=new Map(records.map(r=>[r.id,r])),prepared=[];
 for(const day of preview.model.days){
  for(const item of day.items.filter(i=>i.kind==='activity')){
   const record=byId.get(item.activityId),point=points.get(item.activityId);
   if(!record||!point||record.sourceReview?.identityReviewRequired||record.sourceReview?.conflicts?.length||norm(record.place)!==norm(item.place)||norm(record.name)!==norm(item.title))continue;
   const sourceRef=observationSource(record,point);
   if(!sourceRef||record.place.length>200)continue;
   prepared.push({dayId:day.id,stopId:item.id,label:item.place,savedPlaceId:null,originalPlace:{role:'activity',name:record.place,iataCode:null,address:null,point,source:'published_source',sourceRef,retention:'request_only',reviewRequired:true},proposedPlace:null,alternatives:[]});
  }
 }
 return prepared;
}
export function attachDraftOriginalPlaces(template,prepared){
 const index=new Map(prepared.map(p=>[JSON.stringify([p.dayId,p.stopId,p.label]),p]));
 return {...template,days:template.days.map(day=>({...day,stops:day.stops.map(stop=>{
  const source=index.get(JSON.stringify([day.dayId,stop.id,stop.label]));
  return source&&!stop.savedPlaceId&&!stop.requiredPlaceId?{...stop,originalPlace:source.originalPlace,proposedPlace:source.proposedPlace,alternatives:source.alternatives}:stop;
 })}))};
}
