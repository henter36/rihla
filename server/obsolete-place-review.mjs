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
function groupedEndpoints(leg,reused){
 const byId=new Map();
 for(const row of reused.filter(row=>(row.dependentDayId??row.dayId)===leg.dayId&&[leg.fromItemId,leg.toItemId].includes(row.dependentStopId??row.stopId))){
  if(!byId.has(row.placeId)){byId.set(row.placeId,[])}
  byId.get(row.placeId).push(row);
 }
 return byId;
}
async function isObsolete(diagnostic,id,env,fetcher){
 try{return (await diagnostic(id,{env,fetcher}))?.status==='not_found'}
 catch{return false}
}
function removeObsoleteRows(rows,{forget,current,leg}){
 const issues=[];
 for(const row of rows){
  if(forget(current.id,current.revision,row)){
   issues.push({dayId:leg.dayId,transitionId:leg.transitionId,stopId:row.dependentStopId??row.stopId,code:'ROUTE_SAVED_PLACE_OBSOLETE'});
  }
 }
 return [...new Map(issues.map(issue=>[JSON.stringify([issue.dayId,issue.transitionId,issue.stopId]),issue])).values()];
}
export async function diagnoseObsoletePlace({code,leg,reused,diagnostic,forget,current,env,fetcher,remaining,isLive}){
 const issues=[];
 let requests=0;
 if(!['PROVIDER_ERROR','NO_ROUTE'].includes(code)||typeof forget!=='function'||typeof diagnostic!=='function'||remaining<=0){return {issues,requests}}
 for(const [id,rows] of groupedEndpoints(leg,reused)){
  if(requests>=Math.min(2,remaining)||!isLive()){break}
  requests++;
  if(await isObsolete(diagnostic,id,env,fetcher)&&isLive()){
   issues.push(...removeObsoleteRows(rows,{forget,current,leg}));
  }
 }
 return {issues,requests};
}
