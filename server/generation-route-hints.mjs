// Keep explicit selections in the ephemeral draft, never route estimates or coordinates.
import {waypoint} from './routing-point.mjs';
const key=(day,id)=>JSON.stringify([day,id]);
function stations(day){
 return [{id:'$start',label:day.startPlace},...day.items.filter(i=>i.kind==='activity'||i.kind==='booking').map(i=>({id:i.id,label:i.place})),{id:'$end',label:day.endPlace}];
}
function edges(day){
 return day.items.filter(i=>i.kind==='transition');
}
export function captureDraftRouteHints(preview,selection,review,now){
 if(review.status!=='route_review_ready'||review.canApprove!==true||Date.parse(review.expiresAt)<=now)return null;
 const places=[],choices=[];
 for(const day of preview.model.days){
  const selected=selection.days.find(d=>d.dayId===day.id);
  if(!selected)continue;
  for(const station of stations(day)){
   const stop=selected.stops.find(s=>s.id===station.id&&s.label===station.label);
   if(stop?.confirmed===true&&stop.point===undefined&&waypoint(stop.placeId,undefined)){
    places.push({dayId:day.id,stopId:station.id,label:station.label,placeId:stop.placeId,savedAt:new Date(now).toISOString()});
   }
  }
  for(const edge of edges(day)){
   const leg=selected.legs.find(l=>l.transitionId===edge.id);
   if(leg)choices.push({dayId:day.id,transitionId:edge.id,from:edge.from,to:edge.to,mode:leg.mode});
  }
 }
 return {expiresAt:Date.parse(review.expiresAt),places,choices};
}
export function retainDraftRouteHints(hints,preview,now){
 if(!hints||!Number.isFinite(hints.expiresAt)||hints.expiresAt<=now)return null;
 const places=new Map(),choices=new Map();
 for(const day of preview.model.days){
  for(const station of stations(day))places.set(key(day.id,station.id),station.label);
  for(const edge of edges(day))choices.set(key(day.id,edge.id),edge);
 }
 return {...hints,places:hints.places.filter(p=>places.get(key(p.dayId,p.stopId))===p.label),choices:hints.choices.filter(c=>{
  const e=choices.get(key(c.dayId,c.transitionId));return e?.from===c.from&&e?.to===c.to;
 })};
}
