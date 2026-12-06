// A neighboring untouched day never requires another provider request or
// user confirmation. Its exact already-approved overnight ID is a dependency
// of the affected day's review, not a selected leg or a diagnostic target.
const key=(dayId,stopId)=>JSON.stringify([dayId,stopId]);
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
function dependency(neighbor,neighborStop,neighborLabel,day,stopId,selected,saved){
 if(!neighbor){return null}
 const row=saved.get(key(neighbor.id,neighborStop));
 const stop=day.stops.find(s=>s.id===stopId);
 if(!row||row.label!==neighborLabel||stop?.label!==neighborLabel||!validId(row.placeId)||typeof row.savedAt!=='string'){return null}
 // A coordinate or a different ID cannot prove equality to a saved ID.
 const choice=selected.get(key(day.dayId,stopId));
 if(choice?.placeId!==row.placeId){throw Object.assign(Error('ROUTE_OVERNIGHT_BASE_MISMATCH'),{code:'ROUTE_OVERNIGHT_BASE_MISMATCH'})}
 return row;
}
export function savedOvernightDependencies(current,template,confirmed,saved){
 const affected=new Set(template.days.map(d=>d.dayId)),positions=new Map(current.days.map((day,i)=>[day.id,i]));
 const byStation=new Map(saved.map(row=>[key(row.dayId,row.stopId),row]));
 const selected=new Map(confirmed.map(row=>[key(row.dayId,row.stopId),row]));
 const rows=[];
 for(const day of template.days){
  const index=positions.get(day.dayId),before=current.days[index-1],after=current.days[index+1];
  if(before&&!affected.has(before.id)){
   const row=dependency(before,'$end',before.endPlace,day,'$start',selected,byStation);
   if(row){rows.push(row)}
  }
  if(after&&!affected.has(after.id)){
   const row=dependency(after,'$start',after.startPlace,day,'$end',selected,byStation);
   if(row){rows.push(row)}
  }
 }
 return rows;
}
