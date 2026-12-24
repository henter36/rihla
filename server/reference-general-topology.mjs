// V4 ordered stop topology: a same-day, explicitly returned side trip
// does not end the base stay. No implied edge, date, or return is created.
function edge(segment,from,to){
 return segment?.role==='intercity'&&segment.fromStopId===from&&segment.toStopId===to;
}
function excursionDay(journey,days,base,away){
 const date=away.arrivalDate;
 if(date!==away.departureDate||base.zone!==away.zone||date<base.arrivalDate||date>=base.departureDate)return null;
 const bindings=journey.dayBindings.filter(b=>b.stopId===away.id);
 if(bindings.length!==1)return null;
 const candidates=days.filter(d=>d.id===bindings[0].dayId);
 const day=candidates[0];
 return candidates.length===1&&day.date===date&&day.city===away.city&&day.zone===away.zone?day:null;
}
// Stops are first-visit order. A return edge is recognised only when it
// goes immediately back to the current base and has a uniquely bound day.
export function generalJourneyTopology(journey,days){
 const [first,...rest]=journey.stops,segments=journey.intercity;
 const trips=[];let base=first,cursor=0;
 const invalid={valid:false,trips:[],lastStopId:journey.stops.at(-1)?.id};
 if(!first||new Set(journey.stops.map(s=>s.id)).size!==journey.stops.length)return invalid;
 for(const next of rest){
  const outward=segments[cursor],back=segments[cursor+1];
  if(!edge(outward,base.id,next.id))return invalid;
  if(edge(back,next.id,base.id)){
   const day=excursionDay(journey,days,base,next);
   if(!day)return invalid;
   const pair=[outward,back];
   trips.push({base,day,segments:pair,boundaries:journey.travelSegments.filter(s=>!pair.includes(s))});
   cursor+=2;
  }else{
   base=next;cursor++;
  }
 }
 if(cursor!==segments.length)return invalid;
 return {valid:true,trips,lastStopId:base.id};
}
