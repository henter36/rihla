// Diagnostics only for a shape-checked synthetic whole journey. Preserve the
// model's order, choices and estimates. Not approval or evidence verification.
const issue=(code,subjectId=null)=>({code,subjectId});
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const stamp=v=>typeof v==='string'&&/T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));
const overlaps=(a,b)=>a.start<b.end&&b.start<a.end;
function segmentInterval(s,issues){
 if(s.departAt===null||s.arriveAt===null){
  issues.push(issue('JOURNEY_TRANSPORT_TIME_UNKNOWN',s.id));return null;
 }
 if(!stamp(s.departAt)||!stamp(s.arriveAt)){
  issues.push(issue('JOURNEY_TRANSPORT_TIME_REVIEW',s.id));return null;
 }
 const start=Date.parse(s.departAt),end=Date.parse(s.arriveAt);
 if(end<start||s.durationMinutes!==(end-start)/60000){
  issues.push(issue('JOURNEY_TRANSPORT_TIME_REVIEW',s.id));return null;
 }
 return {start,end,id:s.id};
}
function transportIssues(j,issues){
 const stops=['origin',...j.stops.map(s=>s.id),'origin'];
 if(new Set(stops.slice(0,-1)).size!==stops.length-1||j.travelSegments.length!==stops.length-1){
  issues.push(issue('JOURNEY_STOP_CHAIN_REVIEW'));
 }
 const intervals=[];
 for(const [i,s] of j.travelSegments.entries()){
  let role='intercity';
  if(i===0)role='outbound';
  else if(i===stops.length-2)role='return';
  if(s.fromStopId!==stops[i]||s.toStopId!==stops[i+1]||s.role!==role){
   issues.push(issue('JOURNEY_STOP_CHAIN_REVIEW',s.id));
  }
  const interval=segmentInterval(s,issues);
  if(!interval)continue;
  if(intervals.length&&interval.start<intervals.at(-1).end)issues.push(issue('JOURNEY_TRANSPORT_ORDER_REVIEW',s.id));
  intervals.push(interval);
 }
 return intervals;
}
function lodgingIssues(j,stops,issues){
 const nights=new Set(),groups=new Map();
 for(const group of j.lodging){
  const stop=stops.get(group.stopId);
  if(groups.has(group.id))issues.push(issue('JOURNEY_LODGING_ID_REVIEW',group.id));
  groups.set(group.id,group);
  if(!stop||!group.nights.length)issues.push(issue('JOURNEY_LODGING_STOP_REVIEW',group.id));
  for(const [i,night] of group.nights.entries()){
   if(!date(night)||!stop||night<stop.arrivalDate||night>=stop.departureDate||nights.has(night)||
    (i>0&&Date.parse(night)-Date.parse(group.nights[i-1])!==86400000)){
    issues.push(issue('JOURNEY_LODGING_NIGHT_REVIEW',group.id));
   }
   nights.add(night);
  }
  const options=new Set(group.options.map(o=>o.id));
  if(options.size!==group.options.length||
   (group.chosenOptionId===null?group.selection!=='unselected':!options.has(group.chosenOptionId)||group.selection==='unselected')){
   issues.push(issue('JOURNEY_LODGING_SELECTION_REVIEW',group.id));
  }
 }
 return groups;
}
function dayIssues(j,stops,groups,intervals,issues){
 const bindings=new Map(),ids=new Set(j.travelSegments.map(s=>s.id));
 if(ids.size!==j.travelSegments.length)issues.push(issue('JOURNEY_TRANSPORT_ID_REVIEW'));
 for(const binding of j.dayBindings){
  if(bindings.has(binding.dayId))issues.push(issue('JOURNEY_DAY_BINDING_REVIEW',binding.dayId));
  bindings.set(binding.dayId,binding);
 }
 for(const day of j.referencePlan.days){
  const b=bindings.get(day.id),stop=stops.get(b?.stopId);
  if(!stop||day.city!==stop.city||day.zone!==stop.zone||day.date<stop.arrivalDate||day.date>stop.departureDate){
   issues.push(issue('JOURNEY_DAY_BINDING_REVIEW',day.id));
  }
  if(b?.lodgingGroupId!=null&&groups.get(b.lodgingGroupId)?.stopId!==b.stopId){
   issues.push(issue('JOURNEY_DAY_LODGING_REVIEW',day.id));
  }
  bindings.delete(day.id);
  for(const leg of day.legs){
   if(ids.has(leg.id))issues.push(issue('JOURNEY_TRANSPORT_ID_REVIEW',leg.id));
   ids.add(leg.id);
   if(stamp(leg.departAt)&&stamp(leg.arriveAt)&&intervals.some(i=>overlaps(i,{start:Date.parse(leg.departAt),end:Date.parse(leg.arriveAt)}))){
    issues.push(issue('JOURNEY_DAILY_TRANSPORT_OVERLAP',leg.id));
   }
  }
 }
 for(const id of bindings.keys())issues.push(issue('JOURNEY_DAY_BINDING_REVIEW',id));
}
export function inspectReferenceWholeJourney(j){
 const issues=[],stops=new Map(j.stops.map(s=>[s.id,s]));
 const intervals=transportIssues(j,issues),groups=lodgingIssues(j,stops,issues);
 dayIssues(j,stops,groups,intervals,issues);
 return issues;
}
