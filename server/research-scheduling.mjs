import {evaluateCandidate,marginalRank,diversityPenalty} from './research-ranking.mjs';
import {activityTags} from './research-activity-preferences.mjs';
// Bounded local allocation. No route estimates or provider calls.
// Explore two deterministic orders, keeping fixed items and reviewed windows.
import {minute} from './research-calendar.mjs';
import {knownChain,straightLineMeters,geographySummary} from './research-geography.mjs';
const sum=d=>d.activities.reduce((n,a)=>n+a.duration,0);
const descriptor=(c,policy)=>({place:c.place,tags:policy?.decisions.get(c.id)?.tags??activityTags(c.name)});
const relevance=(c,o,policy,points,crowd,now)=>evaluateCandidate(c,o,{decision:policy?.decisions.get(c.id),points,crowd,now}).score;
function candidateStarts(cursor,latestStart,date,hint){
 if(hint!=null&&hint.date===date&&Number.isInteger(hint.start)&&hint.start>cursor&&hint.start<=latestStart)return [cursor,hint.start];
 return [cursor];
}
function offerInterval({c,d,earliest,latest,cursor,end,policy,points,modelHint,choices,reasons}){
 const latestStart=end-c.calendar.visitMinutes;
 if(cursor>latestStart)return;
 for(const start of candidateStarts(cursor,latestStart,d.date,modelHint)){
  const a={id:c.id,title:c.name,place:c.place,start,duration:c.calendar.visitMinutes,earliest,latest,fixed:false};
  const why=policy?.dayReason(d,c,a);
  if(why){reasons.add(why);continue}
  const before=points?knownChain(d.activities,points):null;
  const delta=before?.count&&points.has(c.id)?knownChain([...d.activities,a],points).meters-before.meters:null;
  choices.push({day:d,activity:a,slack:latestStart-start,delta});
 }
}
function eligibleCalendar(cal){
 return cal&&['range','weekly','daily'].includes(cal.type)&&Array.isArray(cal.eligibleDates)&&Number.isInteger(cal.visitMinutes)&&cal.visitMinutes>0&&!cal.exceptionCheckPending&&!cal.warnings?.includes('SCHEDULE_TEXT_UNCERTAIN');
}
function excludedDate(c,date){
 const cal=c.calendar;
 return !cal.eligibleDates.includes(date)||cal.excludedDates?.includes(date)||c.sourceReview?.excludedDates?.includes(date)||c.sourceReview?.conflicts?.includes(date);
}
function offerDay({c,d,gap,policy,points,modelHint,choices,reasons}){
 const cal=c.calendar,w=cal.dateWindows?.[d.date];
 if(cal.dateWindows&&!w)return;
 const lo=minute(w?.start??cal.openingStart),hi=minute(w?.end??cal.openingEnd);
 if(lo===null||hi===null)return;
 const earliest=Math.max(d.start,lo),latest=Math.min(d.end,hi);
 if(latest-earliest<cal.visitMinutes)return;
 let cursor=earliest;
 const offer=end=>offerInterval({c,d,earliest,latest,cursor,end,policy,points,modelHint,choices,reasons});
 for(const a of [...d.activities].sort((a,b)=>a.start-b.start)){
  offer(Math.min(latest,a.start-gap));
  cursor=Math.max(cursor,a.start+a.duration+gap);
  if(cursor+cal.visitMinutes>latest)break;
 }
 offer(latest);
}
function options(c,days,gap,policy,points,modelHint){
 const choices=[],reasons=new Set();
 if(c.sourceReview?.identityReviewRequired){return {choices,reasons:new Set(['ACTIVITY_IDENTITY_REVIEW_REQUIRED'])}}
 if(!eligibleCalendar(c.calendar))return {choices,reasons};
 for(const d of days){
  if(excludedDate(c,d.date)){
   reasons.add('DATE_EXCLUDED_OR_CONFLICTING');
   continue;
  }
  offerDay({c,d,gap,policy,points,modelHint,choices,reasons});
 }
 choices.sort((a,b)=>Number(matchesHint(b,modelHint))-Number(matchesHint(a,modelHint))||Number(a.day.activities.length>0)-Number(b.day.activities.length>0)||(points?(Number(a.delta===null)-Number(b.delta===null)||(a.delta??0)-(b.delta??0)):0)||sum(a.day)-sum(b.day)||a.day.date.localeCompare(b.day.date)||a.activity.start-b.activity.start);
 return {choices,reasons};
}
function matchesHint(choice,hint){
 return !!hint&&choice.day.date===hint.date&&choice.activity.start===hint.start;
}
function run(cards,original,{gapMinutes,policy,identityKey,usedIdentities,constrained,fallbackReason,points,crowd,now,modelScheduleHints}){
 const days=original.map(d=>({...d,activities:d.activities.map(a=>({...a}))}));
 const used=new Set(usedIdentities),pending=cards.map((c,i)=>({c,i})),withheld=[],scheduled=[],chosen=[],scores=[];
 const anchors=original.flatMap(d=>d.activities.map(a=>descriptor({id:a.id,name:a.title,place:a.place},policy))).filter(a=>a.tags.length);
 while(pending.length){
  let candidates=pending.map(({c,i})=>{
   const decision=policy?.decisions.get(c.id),key=identityKey?.(c.name,c.place);
   const reason=key!==undefined&&used.has(key)?'DUPLICATE_IDENTITY_REVIEW':decision&&!decision.eligible?decision.reasons[0]:null;
   const o=reason?{choices:[],reasons:new Set([reason])}:options(c,days,gapMinutes,policy,points,modelScheduleHints?.get(c.id));
   const point=points?.get(c.id),anchorPoints=points?days.flatMap(d=>d.activities.map(a=>points.get(a.id)).filter(Boolean)):[];
   const separation=point&&anchorPoints.length?Math.min(...anchorPoints.map(p=>straightLineMeters(point,p))):0;
   const rank=o.choices.length?relevance(c,o.choices[0],policy,points,crowd,now):-10;
   return {c,i,key,...o,separation,rank:marginalRank(rank,descriptor(c,policy),[...anchors,...chosen]),availableDays:new Set(o.choices.map(x=>x.day.date)).size,slack:o.choices.reduce((n,x)=>n+x.slack+1,0)};
  });
  if(constrained)candidates.sort((a,b)=>a.availableDays-b.availableDays||a.slack-b.slack||b.rank-a.rank||b.separation-a.separation||a.i-b.i);
  else candidates.sort((a,b)=>b.rank-a.rank||a.i-b.i);
  const next=candidates[0];pending.splice(pending.findIndex(x=>x.i===next.i),1);
  if(!next.choices.length){withheld.push({id:next.c.id,reason:[...next.reasons][0]??fallbackReason(next.c),preferenceReasons:[...next.reasons]});continue}
  const {day,activity}=next.choices[0];day.activities.push(activity);day.activities.sort((a,b)=>a.start-b.start);
  if(next.key!==undefined){
   used.add(next.key);
  }
  scheduled.push(next.c);
  chosen.push(descriptor(next.c,policy));
  scores.push(relevance(next.c,{day,activity},policy,undefined,crowd,now));
 }
 return {days,withheld,scheduled,quality:[days.filter(d=>d.activities.length).length,scheduled.length,scores.reduce((n,x)=>n+x,0)-diversityPenalty([...anchors,...chosen]),scheduled.reduce((n,c)=>n+c.calendar.visitMinutes,0)]};
}
function compare(a,b){
 for(let i=0;i<a.length;i++){
  if(a[i]!==b[i]){
   return a[i]-b[i];
  }
 }
 return 0;
}
function matchedHints(result,hints){
 const scheduledIds=new Set(result.scheduled.map(c=>c.id));
 return result.days.reduce((total,d)=>total+d.activities.filter(a=>scheduledIds.has(a.id)&&matchesHint({day:d,activity:a},hints.get(a.id))).length,0);
}
function preferModelSchedule(proposed,baseline,hints,points){
 if(proposed.scheduled.length!==baseline.scheduled.length||!proposed.scheduled.every(c=>baseline.scheduled.some(b=>b.id===c.id)))return false;
 if(compare(proposed.quality,baseline.quality)<0||matchedHints(proposed,hints)<=matchedHints(baseline,hints))return false;
 const before=geographySummary(baseline.days,points),after=geographySummary(proposed.days,points);
 return before.knownPairCount===after.knownPairCount&&(before.knownPairCount===0||after.knownActivityChainMeters<=before.knownActivityChainMeters);
}
export function scheduleFlexibleCards(cards,days,{gapMinutes=0,policy=null,identityKey,usedIdentities=[],geographicHints=new Map(),crowdObservations,now,modelScheduleHints,measureModelTiming=false,fallbackReason=c=>c.calendar?.exceptionCheckPending?'EXCEPTIONS_REQUIRE_REVIEW':c.calendar?.warnings?.[0]??'NO_FLEXIBLE_SLOT'}={}){
 const args={gapMinutes,policy,identityKey,usedIdentities,fallbackReason,crowd:crowdObservations,now};
 const preferred=run(cards,days,{...args,constrained:false});
 const constrained=run(cards,days,{...args,constrained:true});
 let best=compare(constrained.quality,preferred.quality)>=0?constrained:preferred;
 let strategy=best===constrained?'constraint_first':'preference_first';
 if(geographicHints.size>=2){
  const geo=run(cards,days,{...args,constrained:true,points:geographicHints});
  const sameSet=geo.scheduled.length===best.scheduled.length&&geo.scheduled.every(c=>best.scheduled.some(b=>b.id===c.id));
  const before=geographySummary(best.days,geographicHints),after=geographySummary(geo.days,geographicHints);
  // Compare only the same activities and same number of known pairs; do
  // not reward deleting visits or turning missing location into zero cost.
  if(sameSet&&compare(geo.quality,best.quality)>=0&&before.knownPairCount===after.knownPairCount&&before.knownPairCount>0&&after.knownActivityChainMeters<before.knownActivityChainMeters){best=geo;strategy='geography_hint'}
 }
 const baseline=best;
 // Internal comparison only: model timing is an advisory alternative, never
 // a new opening window or permission to move an existing appointment.
 if(modelScheduleHints?.size){
  const proposed=run(cards,days,{...args,constrained:true,modelScheduleHints,...(geographicHints.size>=2?{points:geographicHints}:{})});
  if(preferModelSchedule(proposed,best,modelScheduleHints,geographicHints)){
   best=proposed;strategy='model_schedule_hint';
  }
 }
 // Keep original arrays so generation's trimmed slot views share activities
 // with the original day boundaries. No fixed time or day is modified.
 for(let i=0;i<days.length;i++)days[i].activities.splice(0,days[i].activities.length,...best.days[i].activities);
 const timing=measureModelTiming?timingComparison(cards,baseline,best,modelScheduleHints??new Map(),strategy):null;
 return {withheld:best.withheld,scheduledIds:best.scheduled.map(c=>c.id),strategy,daysCovered:best.quality[0],geography:geographySummary(best.days,geographicHints),...(timing?{timingComparison:timing}:{})};
}

// Counts only: no candidate identifiers, times, destinations or source text.
// Considered means a proposal has a flexible candidate, not that it is feasible.
function timingComparison(cards,baseline,selected,hints,strategy){
 return {revision:1,retained:hints.size,considered:cards.filter(c=>hints.has(c.id)).length,baselineMatched:matchedHints(baseline,hints),finalMatched:matchedHints(selected,hints),adopted:strategy==='model_schedule_hint'};
}
