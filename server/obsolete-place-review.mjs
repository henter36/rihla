// Resolve an ambiguous route failure only for the exact saved IDs used by the failing leg.
// An ID-only lookup is independently metered; no generic route failure authorizes deletion.
export function savedSelections(template,confirmed){
 const choices=new Map(confirmed.map(row=>[JSON.stringify([row.dayId,row.stopId]),row]));
 const reused=[];
 for(const day of template.days){
  for(const stop of day.stops){
   const chosen=choices.get(JSON.stringify([day.dayId,stop.id]));
   if(chosen&&stop.savedPlaceId===chosen.placeId&&typeof stop.savedAt==='string'){
    reused.push({...chosen,savedAt:stop.savedAt});
   }
  }
 }
 return reused;
}
function endpoints(leg,reused){
 return reused.filter(row=>row.dayId===leg.dayId&&[leg.fromItemId??leg.from,leg.toItemId??leg.to].includes(row.stopId));
}
export async function diagnoseObsoletePlace({code,leg,reused,diagnostic,forget,current,env,fetcher,remaining,isLive}){
 const issues=[];
 let requests=0;
 if(!['PROVIDER_ERROR','NO_ROUTE'].includes(code)||typeof forget!=='function'||typeof diagnostic!=='function'||remaining<=0){return {issues,requests}}
 // The leg's from/to are resolved objects; the stop IDs are retained separately.
 const candidates=endpoints(leg,reused);
 const byId=new Map();
 for(const row of candidates){
  if(!byId.has(row.placeId)){byId.set(row.placeId,[])}
  byId.get(row.placeId).push(row);
 }
 for(const [id,rows] of byId){
  if(requests>=Math.min(2,remaining)||!isLive()){break}
  requests++;
  let checked;
  try{checked=await diagnostic(id,{env,fetcher})}catch{continue}
  if(checked?.status!=='not_found'||!isLive()){continue}
  for(const row of rows){
   if(forget(current.id,current.revision,row)){
    issues.push({dayId:leg.dayId,transitionId:leg.transitionId,stopId:row.stopId,code:'ROUTE_SAVED_PLACE_OBSOLETE'});
   }
  }
 }
 return {issues,requests};
}
