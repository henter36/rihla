// Diagnostics for a shape-checked reference plan. No scheduling, provider
// calls, approval or persistence. Issues describe the model result; the
// coordinator can ask the model to correct it within its authorized budget.
import {localInstant} from './research-transport.mjs';
import {incompleteReferenceLeg} from './reference-partial-task-definition.mjs';
import {partitionReferenceHotelChain} from './reference-whole-leg-chains.mjs';
const minute=(value,max=1440)=>Number.isSafeInteger(value)&&value>=0&&value<=max;
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
 Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
function formatter(zone){
 try{return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23'})}catch{return null}
}
function instant(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::00)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)){return null}
 if(!validDate(value.slice(0,10))||Number(value.slice(11,13))>23){return null}
 const ms=Date.parse(value);
 return Number.isFinite(ms)?ms:null;
}
function localMinute(ms,day,format){
 const p=Object.fromEntries(format.formatToParts(ms).map(part=>[part.type,part.value]));
 const date=p.year+'-'+p.month+'-'+p.day;
 const offset=(Date.parse(date)-Date.parse(day.date))/86400000;
 return offset*1440+Number(p.hour)*60+Number(p.minute);
}
const issue=(code,dayId,subjectId=null)=>({code,dayId,subjectId});
function visitIssues(day){
 const issues=[];let cursor=day.start;
 for(const visit of day.visits){
  const end=visit.start+visit.durationMinutes;
  if(!minute(visit.start,1439)||!minute(visit.durationMinutes)||visit.durationMinutes===0||
    visit.start<day.start||end>day.end){
   issues.push(issue('VISIT_OUTSIDE_DAY',day.id,visit.id));
  }
  if(visit.start<cursor){issues.push(issue('VISIT_ORDER_OR_OVERLAP',day.id,visit.id))}
  cursor=Math.max(cursor,end);
 }
 return issues;
}
// Reuse the established visit-time checks independently of transfer completeness.
export function inspectReferenceVisitTimes(plan){return plan.days.flatMap(day=>visitIssues(day))}
function legTimeIssue(leg,day,format,from,to){
 const depart=instant(leg.departAt),arrive=instant(leg.arriveAt);
 if(depart===null||arrive===null||!Number.isSafeInteger(leg.durationMinutes)||leg.durationMinutes<0||
  (arrive-depart)/60000!==leg.durationMinutes){return 'LEG_TIME_ARITHMETIC'}
 const start=localMinute(depart,day,format),end=localMinute(arrive,day,format);
 // The current day representation has only one zone. Do not imply that a
 // night crossing or a different destination zone is impossible in reality.
 if(start<day.start||end>day.end||end<start){return 'LEG_DAY_REPRESENTATION_REVIEW'}
 if(start<from.finish||end>to.start){return 'LEG_WINDOW_CONFLICT'}
 return null;
}
function boundary(day,value){
 const date=value===1440?new Date(Date.parse(day.date)+86400000).toISOString().slice(0,10):day.date;
 return Date.parse(localInstant(date,value%1440,day.zone));
}
function partialTimingValues(leg){
 const depart=leg.departAt===null?null:instant(leg.departAt);
 const arrive=leg.arriveAt===null?null:instant(leg.arriveAt);
 const duration=leg.durationMinutes;
 if((leg.departAt!==null&&depart===null)||(leg.arriveAt!==null&&arrive===null)||
  (duration!==null&&(!Number.isSafeInteger(duration)||duration<0))){return null}
 return {depart,arrive,duration};
}
function outsideWindow(value,lower,upper){
 return value!==null&&(value<lower||value>upper);
}
function partialWindowIssue({depart,arrive,duration},lower,upper){
 if(lower>upper||outsideWindow(depart,lower,upper)||outsideWindow(arrive,lower,upper)){return 'LEG_WINDOW_CONFLICT'}
 if(depart!==null&&arrive!==null&&
  (arrive<depart||(duration!==null&&(arrive-depart)/60000!==duration))){return 'LEG_TIME_ARITHMETIC'}
 // Known duration must fit even if one or both timestamps are unknown.
 // Bounds are validation only; no inferred timestamp is returned or saved.
 if(duration!==null&&duration>((arrive??upper)-(depart??lower))/60000){return 'LEG_WINDOW_CONFLICT'}
 return null;
}
function partialLegTimeIssue(leg,day,format,from,to,stay){
 if(!incompleteReferenceLeg(leg)){return legTimeIssue(leg,day,format,from,to)}
 const values=partialTimingValues(leg);
 if(!values){return 'LEG_TIME_ARITHMETIC'}
 let lower,upper;
 try{lower=boundary(day,from.finish);upper=boundary(day,to.start)}
 catch{return 'LEG_DAY_REPRESENTATION_REVIEW'}
 // Known stay endpoints may constrain the usable interval even though
 // the daily transfer timestamps themselves are absent. Validation only.
 if(stay){lower=Math.max(lower,stay.start??lower);upper=Math.min(upper,stay.end??upper)}
 return partialWindowIssue(values,lower,upper);
}
// Only a selected, bound overnight option can explain a stop before the
// first visit. Do not introduce a visit or merge the model's two legs.
function partialHotelIssue(day,first,second,stay){
 const a=partialTimingValues(first),b=partialTimingValues(second);
 if(!a||!b)return 'LEG_TIME_ARITHMETIC';
 let lower,upper;
 try{lower=boundary(day,day.start);upper=boundary(day,day.visits[0].start)}
 catch{return 'LEG_DAY_REPRESENTATION_REVIEW'}
 if(stay){lower=Math.max(lower,stay.start??lower);upper=Math.min(upper,stay.end??upper)}
 const code=partialWindowIssue(a,lower,upper)||partialWindowIssue(b,lower,upper);
 if(code)return code;
 // Earliest possible completion of leg 1 and latest possible start of
 // leg 2 are validation bounds, not proposed timestamps. No time is saved.
 const earliest=a.arrive??((a.depart??lower)+(a.duration??0)*60000);
 const latest=b.depart??((b.arrive??upper)-(b.duration??0)*60000);
 return earliest>latest?'LEG_WINDOW_CONFLICT':null;
}
function hotelAnchor(day,format,selected,stay,legacyHotel){
 const [first,second]=day.legs;
 if(!selected||!second||!day.visits.length||first.fromId!==day.id+':start'||
    first.toId!==selected||second.fromId!==selected||second.toId!==day.visits[0].id)return null;
 const subjects=[...day.visits,...day.legs,...day.preliminaryOptions];
 if(selected===day.id+':start'||selected===day.id+':end'||subjects.some(s=>s.id===selected))return null;
 const arrive=instant(first.arriveAt),depart=instant(second.departAt);
 if(arrive===null||depart===null){
  if(legacyHotel)return null;
  return {id:selected,start:day.visits[0].start,finish:day.start,
   chainIssue:partialHotelIssue(day,first,second,stay)};
 }
 // Both original legs still undergo arithmetic, date and window checks.
 const split=localMinute(arrive,day,format);
 return {id:selected,start:split,finish:split,backwards:depart<arrive};
}
// Each gap between actual scheduled visits has one ordered path. An
// intermediate hotel's two timestamps bound a possible stay. A running
// earliest completion is only a proof of feasibility, never stored.
function chainGapIssues(gap,day,format,stay){
 const {from,to,legs}=gap,issues=[];
 let cursor,upper;
 try{cursor=boundary(day,from.finish);upper=boundary(day,to.start)}
 catch{return [issue('LEG_DAY_REPRESENTATION_REVIEW',day.id,legs[0].id)]}
 if(stay){cursor=Math.max(cursor,stay.start??cursor);upper=Math.min(upper,stay.end??upper)}
 for(const leg of legs){
  const values=partialTimingValues(leg);
  const localCode=partialLegTimeIssue(leg,day,format,from,to,stay);
  const code=localCode??(values?partialWindowIssue(values,cursor,upper):'LEG_TIME_ARITHMETIC');
  if(code){issues.push(issue(code,day.id,leg.id));break}
  const {depart,arrive,duration}=values;
  cursor=arrive??((depart??cursor)+(duration??0)*60000);
 }
 return issues;
}
function generalHotelIssues(day,format,stay,chainHotels){
 if(!chainHotels||!day.legs.some(l=>chainHotels.has(l.fromId)||chainHotels.has(l.toId)))return null;
 const gaps=partitionReferenceHotelChain(day,chainHotels);
 if(!gaps)return null;
 return gaps.flatMap(gap=>chainGapIssues(gap,day,format,stay));
}
function legIssues(day,format,checkLeg,selected,stay,legacyHotel,chainHotels){
 const chain=generalHotelIssues(day,format,stay,chainHotels);
 if(chain)return chain;
 const anchors=[{id:day.id+':start',finish:day.start},
  ...day.visits.map(v=>({id:v.id,start:v.start,finish:v.start+v.durationMinutes})),
  {id:day.id+':end',start:day.end}];
 const hotel=hotelAnchor(day,format,selected,stay,legacyHotel);
 if(hotel)anchors.splice(1,0,hotel);
 const expected=new Map(anchors.slice(1).map((to,i)=>[JSON.stringify([anchors[i].id,to.id]),{from:anchors[i],to}]));
 const issues=[];
 for(const leg of day.legs){
  const key=JSON.stringify([leg.fromId,leg.toId]),edge=expected.get(key);
  if(!edge){issues.push(issue('LEG_ADJACENCY_REVIEW',day.id,leg.id));continue}
  expected.delete(key);
  const code=checkLeg(leg,day,format,edge.from,edge.to,stay);
  if(code)issues.push(issue(code,day.id,leg.id));
  else if(edge.from.backwards||edge.from.chainIssue)issues.push(issue(edge.from.chainIssue??'LEG_WINDOW_CONFLICT',day.id,leg.id));
 }
 for(const {to} of expected.values()){issues.push(issue('LEG_MISSING',day.id,to.id))}
 // A malformed hotel path cannot pass by treating the original edges as an
 // unordered set. The legacy reader keeps its historical diagnostics.
 if(chainHotels&&day.legs.some(l=>chainHotels.has(l.fromId)||chainHotels.has(l.toId))&&!issues.length){
  issues.push(issue('LEG_ADJACENCY_REVIEW',day.id,day.legs[0]?.id??null));
 }
 return issues;
}
function inspectSchedule(plan,checkLeg,hotels,stayWindows,legacyHotel,chainHotels){
 const issues=[],seenDays=new Set(),seenSubjects=new Set();let previous='';
 for(const day of plan.days){
  const format=formatter(day.zone);
  if(!validDate(day.date)||!format||!minute(day.start,1439)||!minute(day.end)||day.end<=day.start){
   issues.push(issue('DAY_TIME_REPRESENTATION_REVIEW',day.id));continue;
  }
  if(day.date<=previous||seenDays.has(day.id)){issues.push(issue('DAY_ORDER_OR_ID_REVIEW',day.id))}
  previous=day.date;seenDays.add(day.id);
  for(const subject of [...day.visits,...day.legs,...day.preliminaryOptions]){
   if(seenSubjects.has(subject.id)){issues.push(issue('SUBJECT_ID_DUPLICATE',day.id,subject.id))}
   seenSubjects.add(subject.id);
  }
  issues.push(...visitIssues(day),...legIssues(day,format,checkLeg,hotels?.get(day.id),stayWindows?.get(day.id),legacyHotel,chainHotels?.get(day.id)));
 }
 return issues;
}

// Existing callers stay strict; only the new task reader uses partial checks.
export function inspectReferenceSchedule(plan){return inspectSchedule(plan,legTimeIssue)}
export function inspectPartialReferenceSchedule(plan,hotels,stayWindows,{legacyHotel=false,chainHotels}={}){return inspectSchedule(plan,partialLegTimeIssue,hotels,stayWindows,legacyHotel,chainHotels)}
