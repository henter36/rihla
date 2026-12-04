// Offline, bounded multi-day redistribution. Does not estimate routes.
import { evaluateCoverage } from './research-quality.mjs';
const fail=code=>Object.assign(Error(code),{code});
const int=(v,lo,hi)=>Number.isInteger(v)&&v>=lo&&v<=hi;
const min=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s)?Number(s.slice(0,2))*60+Number(s.slice(3)):null;
const dateOK=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const locked=a=>!!(a.fixed||a.bookingKey||a.completed);
const clone=x=>JSON.parse(JSON.stringify(x));
export const DISTRIBUTION_BUDGET=Object.freeze({candidateEvaluations:600,rounds:6,maxDays:45,maxActivities:100});
function validate(saved){
 const t=saved?.result?.preview?.trip,records=saved?.result?.activities;
 if(!t||!Array.isArray(t.days)||!t.days.length||t.days.length>DISTRIBUTION_BUDGET.maxDays||!Array.isArray(records))throw fail('INVALID_DISTRIBUTION_DRAFT');
 if(!records.every(r=>typeof r?.id==='string')||new Set(records.map(r=>r.id)).size!==records.length)throw fail('DUPLICATE_EVIDENCE_ID');
 const ids=new Set(),dayIds=new Set(),dates=new Set();
 for(const d of t.days){
  if(typeof d.id!=='string'||dayIds.has(d.id)||!dateOK(d.date)||dates.has(d.date)||typeof d.zone!=='string'||!d.zone||!int(d.start,0,1439)||!int(d.end,d.start+1,1440)||!Array.isArray(d.activities)||d.activities.length>40)throw fail('INVALID_DISTRIBUTION_DAY');
  dayIds.add(d.id);dates.add(d.date);
  let end=d.start;
  for(const a of d.activities){
   if(typeof a.id!=='string'||ids.has(a.id)||typeof a.place!=='string'||!a.place||!int(a.start,d.start,d.end-1)||!int(a.duration,1,1440)||a.start+a.duration>d.end||a.start<end||!int(a.earliest??0,0,1440)||!int(a.latest??d.end,0,1440)||a.start<(a.earliest??0)||a.start+a.duration>(a.latest??d.end))throw fail('INVALID_OR_OVERLAPPING_BASELINE');
   ids.add(a.id);end=a.start+a.duration;
  }
 }
 if(ids.size>DISTRIBUTION_BUDGET.maxActivities)throw fail('DISTRIBUTION_ACTIVITY_LIMIT');
 return {t,records:new Map(records.map(r=>[r.id,r]))};
}
function window(a,origin,target,record){
 if(locked(a)||origin.zone!==target.zone||!record||record.status!=='tentative_review_window'||record.place!==a.place||record.issues?.length||record.sourceReview?.identityReviewRequired||record.sourceReview?.conflicts?.length||record.sourceReview?.excludedDates?.includes(target.date)||!record.sourceReview?.eligibleDates?.includes(target.date))return null;
 // Only windows that survived reconciliation; do not reconstruct from
 // a generic recurring rule, a raw model observation or historical fields.
 const w=record.planningWindows?.[target.date],from=min(w?.start),to=min(w?.end);
 if(from===null||to===null||to<=from)return null;
 const earliest=Math.max(target.start,from),latest=Math.min(target.end,to);
 if(earliest+a.duration>latest)return null;
 return {earliest,latest};
}
function insert(d,a,w){
 if(!w||d.activities.length>=40)return false;
 const occupied=[...d.activities].sort((x,y)=>x.start-y.start);
 let cursor=w.earliest;
 const gaps=[];
 for(const b of occupied){
  if(b.start>=cursor+a.duration)gaps.push([cursor,Math.min(w.latest-a.duration,b.start-a.duration)]);
  cursor=Math.max(cursor,b.start+b.duration);
 }
 if(cursor+a.duration<=w.latest)gaps.push([cursor,w.latest-a.duration]);
 const starts=gaps.filter(([lo,hi])=>lo<=hi).map(([lo,hi])=>Math.max(lo,Math.min(hi,a.start))).sort((x,y)=>Math.abs(x-a.start)-Math.abs(y-a.start)||x-y);
 if(!starts.length)return false;
 d.activities.push({...a,start:starts[0],earliest:w.earliest,latest:w.latest});
 d.activities.sort((x,y)=>x.start-y.start||x.id.localeCompare(y.id));return true;
}
function stateScore(days,origins){
 const quality=evaluateCoverage({trip:{days}});
 const empty=quality.days.filter(d=>!d.activityCount).length;
 const countDeficit=quality.days.reduce((n,d)=>n+Math.max(0,d.minActivities-d.activityCount),0);
 const timeDeficit=quality.days.reduce((n,d)=>n+Math.max(0,d.minActivityMinutes-d.activityMinutes),0);
 const samePlacePairs=days.reduce((n,d)=>{const counts=new Map();for(const a of d.activities)counts.set(a.place,(counts.get(a.place)??0)+1);return n+[...counts.values()].reduce((s,c)=>s+c*(c-1)/2,0)},0);
 let moved=0,shift=0;
 for(const d of days)for(const a of d.activities){const original=origins.get(a.id);if(original.date!==d.date)moved++;shift+=Math.abs(a.start-original.start);}
 return {quality,score:[empty,countDeficit,timeDeficit,-samePlacePairs,moved,shift],emptyDays:empty,countDeficit,timeDeficit,samePlacePairs,moved,shift};
}
function better(a,b){for(let i=0;i<a.score.length;i++)if(a.score[i]!==b.score[i])return a.score[i]<b.score[i];return false;}
export function redistributeDays(saved){
 const {t,records}=validate(saved);
 const original=clone(t.days),origins=new Map(original.flatMap(d=>d.activities.map(a=>[a.id,{date:d.date,start:a.start,dayId:d.id}])));
 let current=clone(original),best=stateScore(current,origins),evaluations=0,rounds=0;
 const initial=best,excluded=[];
 for(const d of original)for(const a of d.activities)if(!locked(a)&&!Object.keys(records.get(a.id)?.planningWindows??{}).length)excluded.push({id:a.id,reason:'RECONCILED_DATE_WINDOWS_REQUIRED'});
 // Local search. All candidate schedules must retain every original activity;
 // evaluate moves and swaps without touching other visit times or anchors.
 for(let round=0;round<DISTRIBUTION_BUDGET.rounds;round++){
  let next=null,nextScore=best;
  const consider=candidate=>{evaluations++;const s=stateScore(candidate,origins);if(better(s,nextScore)){next=candidate;nextScore=s;}};
  search: for(let i=0;i<current.length;i++)for(let j=0;j<current.length;j++){
   if(i===j)continue;
   for(const a of current[i].activities){
    if(evaluations>=DISTRIBUTION_BUDGET.candidateEvaluations)break search;
    const w=window(a,current[i],current[j],records.get(a.id));if(!w)continue;
    let c=clone(current);
    c[i].activities=c[i].activities.filter(x=>x.id!==a.id);
    if(insert(c[j],a,w))consider(c);
    // A swap can fit when neither individual move fits, including busy days.
    if(j<i)continue;
    for(const b of current[j].activities){
     if(evaluations>=DISTRIBUTION_BUDGET.candidateEvaluations)break search;
     const back=window(b,current[j],current[i],records.get(b.id));if(!back)continue;
     c=clone(current);c[i].activities=c[i].activities.filter(x=>x.id!==a.id);c[j].activities=c[j].activities.filter(x=>x.id!==b.id);
     if(insert(c[j],a,w)&&insert(c[i],b,back))consider(c);
    }
   }
  }
  if(!next)break;
  current=next;best=nextScore;rounds++;
  if(evaluations>=DISTRIBUTION_BUDGET.candidateEvaluations)break;
 }
 const changes=current.flatMap(d=>d.activities.flatMap(a=>{const old=origins.get(a.id);return old.dayId!==d.id||old.start!==a.start?[{id:a.id,title:a.title,fromDate:old.date,toDate:d.date,originalStart:old.start,proposedStart:a.start,requiresRouteRecheck:true}]:[];}));
 // Existing routes may be dated or tied to a prior sequence. Never transfer
 // them to a proposed order. Preserve original revision, do not approve.
 const proposedTrip={...clone(t),days:current,routes:[]};
 return {status:'multi_day_distribution_preview',canApprove:false,providerRequests:0,sourceRequests:0,routeRequests:0,budget:DISTRIBUTION_BUDGET,evaluations,rounds,searchLimited:evaluations>=DISTRIBUTION_BUDGET.candidateEvaluations||rounds>=DISTRIBUTION_BUDGET.rounds,changes,excluded,comparison:{before:initial.quality,after:best.quality,emptyDaysBefore:initial.emptyDays,emptyDaysAfter:best.emptyDays,activityCountDeficitBefore:initial.countDeficit,activityCountDeficitAfter:best.countDeficit,activityMinutesDeficitBefore:initial.timeDeficit,activityMinutesDeficitAfter:best.timeDeficit,exactPlacePairsBefore:initial.samePlacePairs,exactPlacePairsAfter:best.samePlacePairs},proposedTrip,unscheduled:clone(saved.result.preview.unscheduled??[]),routeVerificationRequired:true,note:'اقتراح زمني محلي محدود، لا يثبت توفر النشاط أو المسار. لا نقل لنشاط ثابت أو محجوز أو مكتمل، ولا إضافة للأنشطة غير المجدولة. تطابق اسم الموقع ليس قياسًا للمسافة. لم تُحسب حالة الطقس أو أزمنة الانتقال أو التفضيلات الجديدة.'};
}
