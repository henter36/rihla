// V4 only: prove explicit local connectors on both sides of an intercity
// segment. The two validation slices never become part of the model plan.
const MINUTE=60000;
function localMinuteOnDay(day,at){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:day.zone,year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at)).map(p=>[p.type,p.value]));
 if(parts.year+'-'+parts.month+'-'+parts.day!==day.date||parts.second!=='00'||at%MINUTE!==0)return null;
 return Number(parts.hour)*60+Number(parts.minute);
}
function uniqueDayStart(day){
 const id=day.id+':start',first=day.legs[0]?.fromId;
 if(first!==id&&first!=='start')return false;
 const refs=day.legs.flatMap(l=>[l.fromId,l.toId]);
 const subjects=[...day.visits,...day.legs,...day.preliminaryOptions];
 return refs.filter(ref=>ref===id||ref==='start').length===1&&!subjects.some(row=>row.id===id||row.id==='start');
}
function uniqueReferences(journey,days,day,segment){
 const from=segment.id+':from',to=segment.id+':to';
 const occupied=new Set(['origin','return_city','start','end',...journey.stops.map(s=>s.id),
  ...journey.travelSegments.map(s=>s.id),...journey.lodging.flatMap(g=>[g.id,...g.options.map(o=>o.id)]),
  ...days.flatMap(d=>[d.id,d.id+':start',d.id+':end',...d.visits.map(v=>v.id),...d.legs.map(l=>l.id),...d.preliminaryOptions.map(o=>o.id)])]);
 if(occupied.has(from)||occupied.has(to))return false;
 const refs=days.flatMap(d=>d.legs.flatMap(l=>[l.fromId,l.toId]));
 return refs.filter(id=>id===from).length===1&&refs.filter(id=>id===to).length===1&&
  uniqueDayStart(day)&&day.legs[0]?.toId===from&&day.legs[1]?.fromId===to;
}
function candidateSegment(journey,days,day,topology){
 const bindings=journey.dayBindings.filter(b=>b.dayId===day.id),binding=bindings[0];
 if(!topology.valid||bindings.length!==1||days.filter(d=>d.id===day.id).length!==1)return null;
 const excursions=new Set(topology.trips.flatMap(t=>t.segments.map(s=>s.id)));
 const moves=journey.intercity.filter(s=>s.toStopId===binding.stopId&&!excursions.has(s.id));
 if(moves.length!==1||new Set(journey.travelSegments.map(s=>s.id)).size!==journey.travelSegments.length)return null;
 const segment=moves[0],source=journey.stops.find(s=>s.id===segment.fromStopId),target=journey.stops.find(s=>s.id===segment.toStopId);
 // Different-zone local-day representations need their own explicit proof.
 if(!source||!target||source.zone!==day.zone||target.zone!==day.zone||target.city!==day.city||
  source.departureDate!==day.date||target.arrivalDate!==day.date)return null;
 return uniqueReferences(journey,days,day,segment)?segment:null;
}
function transferBounds(day,segment,bounds,epoch){
 if(!segment.departAt||!segment.arriveAt||!bounds||bounds.depart===null||bounds.arrive===null)return null;
 const depart=bounds.depart,arrive=bounds.arrive;
 if(depart>=arrive||depart<epoch(day,day.start)||arrive>epoch(day,day.end))return null;
 const before=localMinuteOnDay(day,depart),after=localMinuteOnDay(day,arrive);
 return before!==null&&after!==null&&before>day.start&&after<day.end?{before,after,depart,arrive}:null;
}
function sourceArrival(journey,segment,intervals){
 const previous=journey.travelSegments.slice(0,journey.travelSegments.indexOf(segment)).filter(s=>s.toStopId===segment.fromStopId).at(-1);
 const bounds=intervals.get(previous?.id);
 return bounds?.arrive??bounds?.depart??null;
}
export function oneWayTransferDay(journey,days,day,topology,intervals,epoch){
 const segment=candidateSegment(journey,days,day,topology);
 if(!segment)return null;
 let times;
 try{times=transferBounds(day,segment,intervals.get(segment.id),epoch)}catch{return null}
 if(!times)return null;
 const [first,next,...rest]=day.legs;
 return {
  firstId:first.id,
  originWindow:{start:sourceArrival(journey,segment,intervals),end:times.depart},
  before:{...day,end:times.before,visits:[],legs:[{...first,fromId:day.id+':start',toId:day.id+':end'}]},
  after:{...day,start:times.after,legs:[{...next,fromId:day.id+':start'},...rest]}
 };
}
