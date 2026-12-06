// Presentation only. The structural trip model and route-review template
// retain every adjacency; equal labels are never proof of equal identity.
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
function dayView(day,rows){
 const labels=new Map([['$start',day.startPlace],['$end',day.endPlace]]);
 for(const item of day.items){
  if(item.kind==='activity'||item.kind==='booking'){labels.set(item.id,item.place)}
 }
 const ids=new Map(rows.filter(row=>row.dayId===day.id&&labels.get(row.stopId)===row.label&&validId(row.placeId)).map(row=>[row.stopId,row.placeId]));
 const items=[];
 let removed=0;
 for(const item of day.items){
  if(item.kind==='transition'){
   const id=ids.get(item.fromItemId);
   if(id&&id===ids.get(item.toItemId)&&!['current_origin_reconfirmation_required','historical_transition_not_rechecked'].includes(item.status)){removed++;continue}
  }
  if((item.kind==='activity'||item.kind==='booking')&&ids.has(item.id)){items.push({...item,placeId:ids.get(item.id)})}
  else{items.push(item)}
 }
 // All structural adjacencies were proven to have the same confirmed ID.
 // Do not keep the generic missing-route warning for a no-transfer day.
 if(removed>0&&!items.some(item=>item.kind==='transition')){
  const reasons=day.feasibility.reasons.filter(reason=>reason.code!=='CURRENT_ROUTE_EVIDENCE_MISSING');
  reasons.push({code:'CONFIRMED_NO_TRANSFERS',text:'كل محطات اليوم في المكان المؤكد نفسه؛ لا توجد انتقالات تحتاج قياسًا.'});
  return {...day,items,feasibility:{score:null,reasons}};
 }
 return {...day,items};
}
export function confirmedPlaceView(model,rows){
 if(!Array.isArray(rows)||!rows.length){return model}
 return {...model,days:model.days.map(day=>dayView(day,rows))};
}
