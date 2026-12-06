// Known untouched overnight boundaries are server dependencies, never
// another day of review. Both template hints and validation use one lookup.
const key=(dayId,stopId)=>JSON.stringify([dayId,stopId]);
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
function dependency(neighbor,neighborStop,neighborLabel,day,stopId,saved){
 if(!neighbor){return null}
 const row=saved.get(key(neighbor.id,neighborStop));
 const stop=day.stops.find(s=>s.id===stopId);
 if(!row||row.label!==neighborLabel||stop?.label!==neighborLabel||!validId(row.placeId)||typeof row.savedAt!=='string'){return null}
 return {dayId:day.dayId,stopId,stop,row};
}
function boundaries(current,days,saved){
 const affected=new Set(days.map(d=>d.dayId)),positions=new Map(current.days.map((day,i)=>[day.id,i]));
 const byStation=new Map(saved.map(row=>[key(row.dayId,row.stopId),row]));
 const rows=[];
 for(const day of days){
  const index=positions.get(day.dayId),before=current.days[index-1],after=current.days[index+1];
  if(before&&!affected.has(before.id)){
   const row=dependency(before,'$end',before.endPlace,day,'$start',byStation);
   if(row){rows.push(row)}
  }
  if(after&&!affected.has(after.id)){
   const row=dependency(after,'$start',after.startPlace,day,'$end',byStation);
   if(row){rows.push(row)}
  }
 }
 return rows;
}
export function attachRequiredOvernightPlaces(current,days,saved){
 for(const {stop,row} of boundaries(current,days,saved)){
  stop.requiredPlaceId=row.placeId;
  stop.requiredSavedAt=row.savedAt;
 }
}
export function savedOvernightDependencies(current,template,confirmed,saved){
 const selected=new Map(confirmed.map(row=>[key(row.dayId,row.stopId),row]));
 const rows=boundaries(current,template.days,saved);
 for(const {dayId,stopId,row} of rows){
  if(selected.get(key(dayId,stopId))?.placeId!==row.placeId){
   throw Object.assign(Error('ROUTE_OVERNIGHT_BASE_MISMATCH'),{code:'ROUTE_OVERNIGHT_BASE_MISMATCH'});
  }
 }
 return rows.map(({row,dayId,stopId})=>({...row,dependentDayId:dayId,dependentStopId:stopId}));
}
