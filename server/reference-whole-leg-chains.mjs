// Ordered v2 legs are the model's path; hotel IDs identify places, not
// visits. Each occurrence belongs to its adjacent incoming/outgoing legs.
// Partition at the original day/visit anchors, without reordering or
// introducing any new subject.
export function partitionReferenceHotelChain(day,eligible){
 const anchors=[{id:day.id+':start',finish:day.start},
  ...day.visits.map(v=>({id:v.id,start:v.start,finish:v.start+v.durationMinutes})),
  {id:day.id+':end',start:day.end}];
 const gaps=[];
 let index=1,from=anchors[0].id,legs=[];
 for(const leg of day.legs){
  const next=anchors[index];
  if(!next||leg.fromId!==from||leg.fromId===leg.toId)return null;
  legs.push(leg);from=leg.toId;
  if(from===next.id){
   gaps.push({from:anchors[index-1],to:next,legs});
   index++;legs=[];
  }else if(!eligible.has(from))return null;
 }
 return index===anchors.length&&legs.length===0?gaps:null;
}
