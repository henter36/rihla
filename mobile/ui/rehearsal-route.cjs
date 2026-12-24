// Follow explicit V4 edges in first-visit order. Only a paired return to
// the same base on a unique local day can inherit the base's lodging.
function edge(leg,from,to){
 return leg?.role==='intercity'&&leg.fromStopId===from.id&&leg.toStopId===to.id;
}
function awayDay(j,base,away){
 const date=away.arrivalDate;
 if(!date||away.departureDate!==date||base.zone!==away.zone||
    date<base.arrivalDate||date>=base.departureDate)return null;
 const matches=j.dayBindings.filter(b=>b?.stopId===away.id);
 if(matches.length!==1)return null;
 const day=j.referencePlan.days.find(d=>d.id===matches[0].dayId);
 return day&&day.date===date&&day.city===away.city&&day.zone===away.zone?day:null;
}
function rehearsalRoute(j){
 if(!Array.isArray(j.intercity)||!Array.isArray(j.dayBindings))return null;
 if(new Set(j.stops.map(stop=>stop.id)).size!==j.stops.length)return null;
 let base=j.stops[0],i=0;
 if(j.outbound?.stopId!==base.id)return null;
 const arrivals=new Map(),excursions=new Map();
 for(const stop of j.stops.slice(1)){
  const out=j.intercity[i++],back=j.intercity[i];
  if(!edge(out,base,stop))return null;
  arrivals.set(stop.id,{base,out});
  if(edge(back,stop,base)){
   const day=awayDay(j,base,stop);
   if(!day)return null;
   excursions.set(day.id,{day,base,away:stop,out,back});
   i++;
  }else base=stop;
 }
 if(i!==j.intercity.length||j.return?.stopId!==base.id)return null;
 return {arrivals,excursions};
}
module.exports={rehearsalRoute};
