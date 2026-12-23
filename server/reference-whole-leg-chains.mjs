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

// Intercity segments remain main transport. For validation only, splice them
// between exactly matching, explicit segment endpoint references in the
// ordered daily path. The two distinct endpoint IDs cannot be inferred from
// free text or timing, or reused as visits or lodging options.
export function referenceExcursionChain(day,segments,occupied=new Set()){
 if(segments.length!==2||segments[0].id===segments[1].id)return null;
 const anchors=new Set(segments.flatMap(s=>[s.id+':from',s.id+':to']));
 if([...anchors].some(id=>occupied.has(id)||day.legs.flatMap(l=>[l.fromId,l.toId]).filter(ref=>ref===id).length!==1))return null;
 const legs=[];let next=0;
 for(const leg of day.legs){
  const prev=legs.at(-1),segment=segments[next];
  if(segment&&prev?.toId===segment.id+':from'&&leg.fromId===segment.id+':to'){
   legs.push({...segment,fromId:segment.id+':from',toId:segment.id+':to'});
   next++;
  }
  legs.push(leg);
 }
 return next===segments.length?{day:{...day,legs},anchors}:null;
}
