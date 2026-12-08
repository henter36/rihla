// Request-local preparation; never serialize provider names/addresses or
// trigger a lookup on read, restore, or route template. One call per query.
import {prepareStopPlaces} from './stop-place-preparation.mjs';
const stationKey=p=>JSON.stringify([p.dayId,p.stopId,p.label]);
export function currentPreparedPlaces(preview,original,prepared=[]){
 const byKey=new Map(prepared.map(p=>[stationKey(p),p])),byOriginal=new Map(original.map(p=>[stationKey(p),p]));
 const rows=[];
 for(const day of preview.model.days){
  const stations=[{id:'$start',place:day.startPlace},...day.items.filter(i=>i.kind==='activity'||i.kind==='booking'),{id:'$end',place:day.endPlace}];
  for(const item of stations){
   const key=stationKey({dayId:day.id,stopId:item.id,label:item.place});
   const prior=byKey.get(key),source=byOriginal.get(key);
   if(prior)rows.push({...prior,originalPlace:source?.originalPlace??null});
   else if(source)rows.push(source);
  }
 }
 return rows;
}
export async function prepareGeneratedPlaces(preview,original,{search,env,fetcher}){
 const stations=preview.model.days.flatMap(day=>[
  {dayId:day.id,stopId:'$start',label:day.startPlace},
  ...day.items.filter(i=>i.kind==='activity'||i.kind==='booking').map(i=>({dayId:day.id,stopId:i.id,label:i.place})),
  {dayId:day.id,stopId:'$end',label:day.endPlace}
 ]);
 const evidence=original.map(p=>({dayId:p.dayId,stopId:p.stopId,label:p.label,evidence:p.originalPlace}));
 return prepareStopPlaces({stations,evidence,destination:preview.trip.destination},{search,env,fetcher});
}
