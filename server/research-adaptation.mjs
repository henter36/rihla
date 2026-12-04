// Offline response to explicitly supplied disruption reports. No live weather
// claims, no booking mutation, no automatic application of suggestions.
import { localInstant } from './research-transport.mjs';
import { normalizeActivityPreferences } from './research-activity-preferences.mjs';
const fail=code=>Object.assign(Error(code),{code});
const int=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
const str=(s,n=500)=>typeof s==='string'&&s.trim().length>0&&s.length<=n;
const dateOK=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const stamp=s=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(s))return null;const t=Date.parse(s);return Number.isFinite(t)&&new Date(t).toISOString().slice(0,19)===s.slice(0,19)?t:null;};
const min=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s)?Number(s.slice(0,2))*60+Number(s.slice(3)):null;
const locked=a=>!!(a.fixed||a.bookingKey||a.completed);
const overlap=(a,b,c,d)=>a<d&&b>c;
const weather=['rain','heat','wind','snow','storm'];
const kinds=[...weather,'closure','route_disruption'];
export const ADAPTATION_BUDGET=Object.freeze({signals:100,activities:100,alternativesPerActivity:3,candidateChecks:12000});
function validate(saved,report,now){
 const trip=saved?.result?.preview?.trip,records=saved?.result?.activities;
 if(!trip||!str(trip.id)||!int(trip.revision,1,Number.MAX_SAFE_INTEGER)||!Array.isArray(trip.days)||!int(trip.days.length,1,45)||!Array.isArray(records)||!Number.isFinite(now))throw fail('INVALID_ADAPTATION_DRAFT');
 const dayIds=new Set(),ids=new Map(),dates=new Set();
 for(const d of trip.days){
  if(!str(d.id)||dayIds.has(d.id)||!dateOK(d.date)||dates.has(d.date)||!int(d.start,0,1439)||!int(d.end,d.start+1,1440)||!Array.isArray(d.activities)||d.activities.length>40)throw fail('INVALID_ADAPTATION_DAY');
  localInstant(d.date,d.start,d.zone);
  dayIds.add(d.id);dates.add(d.date);
  let previous=d.start;
  for(const a of d.activities){
   if(!str(a.id)||ids.has(a.id)||!str(a.title)||!str(a.place)||!int(a.start,d.start,d.end-1)||!int(a.duration,1,1440)||a.start+a.duration>d.end||a.start<previous||!int(a.earliest??0,0,1440)||!int(a.latest??d.end,0,1440)||a.start<(a.earliest??0)||a.start+a.duration>(a.latest??d.end))throw fail('INVALID_ADAPTATION_ACTIVITY');
   ids.set(a.id,a);previous=a.start+a.duration;
  }
 }
 if(ids.size>ADAPTATION_BUDGET.activities||records.some(r=>!str(r?.id))||new Set(records.map(r=>r.id)).size!==records.length)throw fail('INVALID_ADAPTATION_DRAFT');
 if(!report||report.tripId!==trip.id||report.baseRevision!==trip.revision||!Array.isArray(report.signals)||report.signals.length>ADAPTATION_BUDGET.signals||!Array.isArray(report.exposure??[])||(report.exposure??[]).length>100)throw fail('ADAPTATION_REPORT_MISMATCH');
 const allRecords=new Map(records.map(r=>[r.id,r]));
 const signalIds=new Set(),active=[],stale=[];
 for(const s of report.signals){
  if(!s||!str(s.id,100)||signalIds.has(s.id)||!kinds.includes(s.kind)||!['advisory','disruptive','severe'].includes(s.severity)||!dates.has(s.date)||!int(s.start,0,1439)||!int(s.end,s.start+1,1440)||!str(s.source,1000)||!str(s.basis,1000)||!['day','place','activity'].includes(s.scope))throw fail('INVALID_DISRUPTION_SIGNAL');
  signalIds.add(s.id);
  const a=ids.get(s.activityId)??allRecords.get(s.activityId);
  if(s.scope==='day'&&(s.activityId!==undefined||s.place!==undefined)||s.scope==='place'&&(!str(s.place)||s.activityId!==undefined)||s.scope==='activity'&&(!str(s.activityId)||!str(s.place)||!a||a.place!==s.place))throw fail('INVALID_SIGNAL_SCOPE');
  const issued=stamp(s.checkedAt),expiry=stamp(s.validUntil);
  if(issued===null||expiry===null||issued>now||expiry<issued)throw fail('INVALID_SIGNAL_TIME');
  const ageLimit=(weather.includes(s.kind)?6:24)*3600000;
  const row={...s,provenance:'supplied_report_not_independently_verified'};
  if(now>expiry||now-issued>ageLimit)stale.push(row);else active.push(row);
 }
 const exposure=new Map();
 for(const x of report.exposure??[]){
  const a=ids.get(x?.id)??allRecords.get(x?.id);
  if(!a||exposure.has(x.id)||(a.title??a.name)!==x.name||a.place!==x.place||!['indoor','outdoor','mixed'].includes(x.setting)||!str(x.basis,1000))throw fail('INVALID_EXPOSURE_FACT');
  exposure.set(x.id,{setting:x.setting,basis:x.basis,provenance:'user_reported_not_independently_verified'});
 }
 return {trip,records:allRecords,active,stale,exposure};
}
function scoped(s,d,a){
 return s.date===d.date&&(s.scope==='day'||s.scope==='place'&&s.place===a.place||s.scope==='activity'&&s.activityId===a.id&&s.place===a.place);
}
function impacts(signals,d,a,exposure){
 return signals.filter(s=>scoped(s,d,a)&&overlap(s.start,s.end,a.start,a.start+a.duration)).map(s=>{
  const setting=exposure.get(a.id)?.setting??'unknown';
  let action='review_required';
  if(s.kind==='route_disruption')action='route_review';
  else if(s.kind==='closure'||s.severity==='severe')action='avoid_reported_window';
  else if(s.severity!=='advisory'&&setting!=='unknown')action=setting==='indoor'?'access_review':'avoid_reported_window';
  return {signalId:s.id,kind:s.kind,action};
 });
}
function future(d,start,now){try{return Date.parse(localInstant(d.date,start,d.zone))>=now;}catch{return false;}}
function window(a,record,d){
 if(!record||record.status!=='tentative_review_window'||record.place!==a.place||record.name!==a.title||record.issues?.length||record.sourceReview?.identityReviewRequired||record.sourceReview?.conflicts?.length||record.sourceReview?.excludedDates?.includes(d.date)||!record.sourceReview?.eligibleDates?.includes(d.date))return null;
 const w=record.planningWindows?.[d.date],lo=min(w?.start),hi=min(w?.end);
 if(lo===null||hi===null||hi<=lo)return null;
 return {earliest:Math.max(lo,d.start),latest:Math.min(hi,d.end)};
}
function fits(a,others,p,decisions){
 const gap=p?.minGapMinutes??0;
 if(others.some(b=>overlap(a.start,a.start+a.duration,b.start-gap,b.start+b.duration+gap)))return false;
 if(p?.maxDailyActivities!=null&&others.length+1>p.maxDailyActivities)return false;
 if(p?.maxDailyVisitMinutes!=null&&others.reduce((n,b)=>n+b.duration,0)+a.duration>p.maxDailyVisitMinutes)return false;
 if(p?.maxVisitMinutes!=null&&a.duration>p.maxVisitMinutes||p?.excludedActivityIds?.includes(a.id))return false;
 if(p&&(p.childAges.length||p.maxEffort!==null||p.dailyAdmissionBudget)&&decisions.get(a.id)?.eligible!==true)return false;
 if(p?.dailyAdmissionBudget){
  const costs=[a,...others].map(b=>decisions.get(b.id)?.partyAdmissionEstimate);
  if(costs.some(c=>!c||c.currency!==p.dailyAdmissionBudget.currency||typeof c.amount!=='number'||!Number.isFinite(c.amount)||c.amount<0)||costs.reduce((n,c)=>n+c.amount,0)>p.dailyAdmissionBudget.amount+1e-8)return false;
 }
 return true;
}
export function adaptationTemplate(saved){
 const t=saved?.result?.preview?.trip;
 if(!t||!str(t.id)||!int(t.revision,1,Number.MAX_SAFE_INTEGER))throw fail('INVALID_ADAPTATION_DRAFT');
 return {tripId:t.id,baseRevision:t.revision,signals:[],exposure:[]};
}
export function assessAdaptation(saved,report,{now=Date.now()}={}){
 const {trip,records,active,stale,exposure}=validate(saved,report,now);
 const p=normalizeActivityPreferences(saved.result.preview.activityPreferences??saved.input?.activityPreferences);
 const decisions=new Map((saved.result.preview.activityPreferenceDecisions??[]).map(x=>[x.id,x]));
 let checks=0,limited=false;
 const affected=[],routeReviews=[];
 for(const d of trip.days){
  // Route notices apply to the day's access review even when they do not
  // overlap a visit: itinerary has no verified, timed legs in this module.
  for(const s of active.filter(s=>s.date===d.date&&s.kind==='route_disruption'))routeReviews.push({dayId:d.id,signalId:s.id,scope:s.scope,place:s.place??null,activityId:s.activityId??null,reason:'ROUTE_RECHECK_REQUIRED'});
  for(const a of d.activities){
   const hit=impacts(active,d,a,exposure);
   if(!hit.length)continue;
   const item={activityId:a.id,title:a.title,date:d.date,start:a.start,protected:locked(a),impacts:hit,exposure:exposure.get(a.id)??null,alternatives:[],action:'review_required'};
   if(a.completed)item.action='completed_history_unchanged';
   else if(locked(a))item.action='protected_activity_contact_provider';
   else if(!future(d,a.start,now))item.action='in_progress_or_past_review';
   else if(hit.some(x=>x.action==='avoid_reported_window')){
    item.action='reschedule_review';
    const alternatives=[];
    for(const target of trip.days){
     if(target.zone!==d.zone||target.activities.some(b=>b.completed)||checks>=ADAPTATION_BUDGET.candidateChecks)continue;
     const w=window(a,records.get(a.id),target);if(!w)continue;
     const others=target.activities.filter(b=>b.id!==a.id);
     // Candidate boundaries only, not a continuous or globally optimal search.
     const relevant=active.filter(s=>scoped(s,target,a));
     const candidates=[w.earliest,Math.max(w.earliest,a.start),...others.map(b=>b.start+b.duration+(p?.minGapMinutes??0)),...relevant.map(s=>s.end)];
     for(const start of [...new Set(candidates)].sort((x,y)=>x-y)){
      if(checks>=ADAPTATION_BUDGET.candidateChecks){limited=true;break;}
      checks++;
      if(start<w.earliest||start+a.duration>w.latest||!future(target,start,now))continue;
      const next={...a,start};
      if(!fits(next,others,p,decisions)||impacts(active,target,next,exposure).length||active.some(s=>s.date===target.date&&s.kind==='route_disruption'))continue;
      alternatives.push({date:target.date,dayId:target.id,start,duration:a.duration,earliest:w.earliest,latest:w.latest,requiresRouteRecheck:true,requiresSourceAndWeatherRecheck:true,availabilityConfirmed:false});
     }
    }
    item.alternatives=alternatives.sort((x,y)=>(x.date===d.date?0:1)-(y.date===d.date?0:1)||Math.abs(x.start-a.start)-Math.abs(y.start-a.start)||x.date.localeCompare(y.date)||x.start-y.start).slice(0,ADAPTATION_BUDGET.alternativesPerActivity);
    if(!item.alternatives.length)item.action='no_supported_alternative';
   }
   affected.push(item);
  }
 }
 return {status:'disruption_advisory_preview',tripId:trip.id,baseRevision:trip.revision,canApprove:false,providerRequests:0,sourceRequests:0,routeRequests:0,budget:ADAPTATION_BUDGET,candidateChecks:checks,searchLimited:limited||checks>=ADAPTATION_BUDGET.candidateChecks,activeSignals:active,staleSignals:stale,affected,routeReviews,summary:{activeSignals:active.length,staleSignals:stale.length,affectedActivities:affected.length,protectedActivities:affected.filter(a=>a.protected).length,activitiesWithAlternatives:affected.filter(a=>a.alternatives.length).length},note:'تنبيهات مقدمة للمحرك وليست تحققًا حيًا. البدائل مستقلة ولا تُجمع تلقائيًا، ولا تثبت السلامة أو الطقس أو التشغيل أو المسار. لا تغيير للحجوزات أو البرنامج.'};
}
