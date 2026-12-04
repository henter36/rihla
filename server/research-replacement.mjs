// Evidence-gated replacement proposals for the active day. Never apply an edit.
import {prepareReplan} from './research-active-replan.mjs';
import {geoManifest,validateSelections} from './research-geo.mjs';
import {previewTransport} from './research-transport.mjs';
import {normalizeActivityPreferences,activityPolicy} from './research-activity-preferences.mjs';
import {discover} from './providers.mjs';
import {evidenceSegments,normalizeActivities} from './research-plan.mjs';
import {extractLocal} from './research-local.mjs';
const fail=code=>Object.assign(Error(code),{code});
const text=(s,n=500)=>typeof s==='string'&&s.trim().length>0&&s.length<=n;
const int=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
const minute=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s)?Number(s.slice(0,2))*60+Number(s.slice(3)):null;
const identity=(name,place)=>JSON.stringify([name,place].map(s=>String(s??'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ')));
const locked=a=>!!(a.fixed||a.bookingKey||a.completed);
export const REPLACEMENT_LIMITS=Object.freeze({savedCandidates:100,displayCandidates:6,routeRequests:24,discoveryRequests:1,discoveryToolCalls:6,discoveryOutputTokens:10000,notFinancialCap:true});
function setup(saved,state,selection,targetId,now){
 const q=prepareReplan(saved,state,selection,{now}),day=q.working.result.preview.trip.days[0];
 const index=day.activities.findIndex(a=>a.id===targetId);
 if(index<0)throw fail('REPLACEMENT_TARGET_NOT_PENDING');
 const target=day.activities[index];
 if(locked(target))throw fail('PROTECTED_REPLACEMENT_TARGET');
 if(q.remaining.some(a=>a.protected&&a.originalStart<q.departure))throw fail('PROTECTED_APPOINTMENT_ALREADY_MISSED');
 const records=saved.result.activities;
 if(!Array.isArray(records)||records.length>REPLACEMENT_LIMITS.savedCandidates||records.some(r=>!text(r?.id)||!text(r.name)||!text(r.place))||new Set(records.map(r=>r.id)).size!==records.length)throw fail('INVALID_REPLACEMENT_RECORDS');
 const used=saved.result.preview.trip.days.flatMap(d=>d.activities);
 const prefs=normalizeActivityPreferences(saved.result.preview.activityPreferences??saved.input?.activityPreferences);
 const decisions=new Map((saved.result.preview.activityPreferenceDecisions??[]).map(d=>[d.id,d]));
 return {q,day,index,target,records,ids:new Set(used.map(a=>a.id)),identities:new Set(used.map(a=>identity(a.title,a.place))),prefs,decisions};
}
function evaluate(c,ctx){
 const {day,target,prefs,decisions,q,index}=ctx;
 const reasons=[],warnings=['SOURCE_AND_AVAILABILITY_RECHECK_REQUIRED','WEATHER_AND_ACCESS_RECHECK_REQUIRED','ROUTE_RECHECK_REQUIRED'];
 if(c.status!=='tentative_review_window'||c.issues?.length||c.sourceReview?.identityReviewRequired||c.sourceReview?.conflicts?.length||c.sourceReview?.excludedDates?.includes(day.date)||!c.sourceReview?.eligibleDates?.includes(day.date))reasons.push('REVIEWED_DATE_WINDOW_REQUIRED');
 const w=c.planningWindows?.[day.date],lo=minute(w?.start),hi=minute(w?.end),duration=c.planningVisitMinutes;
 if(lo===null||hi===null||hi<=lo)reasons.push('REVIEWED_DATE_WINDOW_REQUIRED');
 if(!int(duration,1,1440))reasons.push('VISIT_DURATION_REQUIRED');
 const prev=day.activities[index-1],next=day.activities[index+1],gap=prefs?.minGapMinutes??0;
 const earliest=Math.max(day.start,lo??day.end,prev?prev.start+prev.duration+gap:0);
 const latest=Math.min(day.end,hi??0,next?next.start-gap:day.end);
 const start=Math.max(earliest,target.start);
 if(int(duration,1,1440)&&start+duration>latest)reasons.push('INSUFFICIENT_TIME_WINDOW');
 let d=decisions.get(c.id);
 if(prefs&&!d)d=activityPolicy([{id:c.id,name:c.name,place:c.place,durationMinutes:duration}],prefs).decisions.get(c.id);
 if(prefs){
  if(d&&!d.eligible)reasons.push(...d.reasons);
  if(prefs.excludedActivityIds.includes(c.id))reasons.push('USER_EXCLUDED_ACTIVITY');
  if(prefs.maxVisitMinutes!==null&&duration>prefs.maxVisitMinutes)reasons.push('VISIT_DURATION_LIMIT');
  const spent=q.history.filter(h=>h.reportedState!=='skipped').map(h=>h.activity);
  const rest=day.activities.filter(a=>a.id!==target.id);
  if(prefs.maxDailyActivities!==null&&spent.length+rest.length+1>prefs.maxDailyActivities)reasons.push('DAILY_ACTIVITY_COUNT_LIMIT');
  if(prefs.maxDailyVisitMinutes!==null){
   if(spent.length)reasons.push('ACTUAL_VISIT_DURATION_UNKNOWN');
   else if(rest.reduce((n,a)=>n+a.duration,0)+duration>prefs.maxDailyVisitMinutes)reasons.push('DAILY_VISIT_MINUTES_LIMIT');
  }
  if(prefs.dailyAdmissionBudget){
   // Do not assume the replaced or previously skipped activity was refunded.
   const costs=[...q.history.map(h=>h.activity),...rest,target].map(a=>decisions.get(a.id)?.partyAdmissionEstimate).concat(d?.partyAdmissionEstimate??null);
   if(costs.some(x=>!x||x.currency!==prefs.dailyAdmissionBudget.currency||typeof x.amount!=='number'||!Number.isFinite(x.amount)||x.amount<0))reasons.push('PARTY_ADMISSION_ESTIMATE_UNKNOWN');
   else if(costs.reduce((n,x)=>n+x.amount,0)>prefs.dailyAdmissionBudget.amount+1e-8)reasons.push('DAILY_ADMISSION_BUDGET_LIMIT');
   warnings.push('ACTUAL_COST_AND_REFUND_UNVERIFIED');
  }
  warnings.push(...(d?.warnings??[]));
 }
 return {id:c.id,name:c.name,place:c.place,date:day.date,status:reasons.length?'withheld':'tentative_time_candidate',reasons:[...new Set(reasons)],warnings:[...new Set(warnings)],interestScore:d?.score??0,proposedActivity:reasons.length?null:{id:c.id,title:c.name,place:c.place,start,duration,earliest,latest},availabilityConfirmed:false,routeConfirmed:false};
}
function planFor(ctx){
 const candidates=ctx.records.filter(c=>!ctx.ids.has(c.id)&&!ctx.identities.has(identity(c.name,c.place))).map(c=>evaluate(c,ctx));
 const ready=candidates.filter(c=>c.status==='tentative_time_candidate').sort((a,b)=>b.interestScore-a.interestScore||a.proposedActivity.start-b.proposedActivity.start||a.id.localeCompare(b.id));
 return {status:'replacement_candidates_preview',canApprove:false,tripId:ctx.q.tripId,baseRevision:ctx.q.baseRevision,date:ctx.day.date,target:{id:ctx.target.id,title:ctx.target.title},departure:ctx.q.departure,providerRequests:0,routeRequests:0,budget:REPLACEMENT_LIMITS,candidates:ready.slice(0,REPLACEMENT_LIMITS.displayCandidates),withheld:candidates.filter(c=>c.status==='withheld'),additionalDiscoveryRecommended:!ready.length,note:'مرشحات زمنية من البيانات المحفوظة، لا إثبات للتشغيل أو الطقس أو المسار. لا حذف للنشاط الأصلي.'};
}
export function replacementPlan(saved,state,selection,targetId,{now=Date.now()}={}){
 return planFor(setup(saved,state,selection,targetId,now));
}
export async function previewReplacement(saved,state,selection,targetId,chosen,{now=Date.now(),route,env=process.env,fetcher=fetch,bufferMinutes=5}={}){
 const ctx=setup(saved,state,selection,targetId,now),plan=planFor(ctx),candidate=plan.candidates.find(c=>c.id===chosen?.id);
 if(!candidate)throw fail('REPLACEMENT_CANDIDATE_NOT_ELIGIBLE');
 if(chosen.name!==candidate.name||chosen.place!==candidate.place||chosen.confirmed!==true||typeof chosen.placeId!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(chosen.placeId))throw fail('REPLACEMENT_PLACE_CONFIRMATION_REQUIRED');
 const {q,day,index}=ctx,selected=validateSelections(q.manifest,q.selection).selected;
 const ids=new Map(q.manifest.places.filter(p=>selected.has(p.slot)).map(p=>[p.label,selected.get(p.slot)]));
 if(ids.has(candidate.place)&&ids.get(candidate.place)!==chosen.placeId)throw fail('REPLACEMENT_PLACE_ID_CONFLICT');
 ids.set(candidate.place,chosen.placeId);
 const activities=day.activities.map((a,i)=>i===index?candidate.proposedActivity:{...a});
 const working={...q.working,result:{...q.working.result,preview:{...q.working.result.preview,trip:{...q.working.result.preview.trip,days:[{...day,activities}],routes:[]}}}};
 const m=geoManifest(working),s={fingerprint:m.fingerprint,places:Object.fromEntries(m.places.map(p=>[p.slot,{placeId:ids.get(p.label)??'',confirmed:ids.has(p.label)}]))};
 const missing=validateSelections(m,s).missing;
 if(missing.length)return {...plan,status:'replacement_blocked',candidate,missing,issues:[{code:'PLACE_SELECTION_REQUIRED'}],routePreview:null};
 const policy={...q.policy,fingerprint:m.fingerprint,days:[{...q.policy.days[0],legs:[...activities.map(a=>({to:a.id,modes:[...state.allowedModes]})),{to:'$return',modes:[...state.allowedModes]}]}]};
 const result=await previewTransport(m,working,s,policy,{now,route,env,fetcher,bufferMinutes,stopOnConflict:true,minActivityGap:q.minActivityGap});
 const d=result.days[0];
 if(state.carState==='at_current'){
  const confirmed=validateSelections(m,s).selected;let car=confirmed.get(m.days[0].startSlot);
  for(const l of d.legs)if(l.mode==='car')car=confirmed.get(l.to);
  if(car!==confirmed.get(m.days[0].endSlot)&&!d.issues.some(i=>i.code==='CAR_NOT_RETURNED'))d.issues.push({code:'CAR_NOT_RETURNED'});
 }
 if(d.issues.length)d.status='blocked';
 return {...plan,status:d.status==='blocked'?'replacement_blocked':'replacement_route_preview',candidate,routeRequests:result.routeRequestsAttempted,issues:d.issues,routePreview:{...result,summary:{daysFeasible:d.status==='blocked'?0:1,daysBlocked:d.status==='blocked'?1:0}},changes:d.activities.filter(a=>a.id!==candidate.id&&a.proposedStart!==null&&a.proposedStart!==undefined&&a.proposedStart!==a.start).map(a=>({id:a.id,originalStart:a.start,proposedStart:a.proposedStart})),note:'معاينة لمسارات بديل واحد؛ لا اعتماد ولا إلغاء أو حجز. يلزم مراجعة التشغيل والطقس والتكلفة.'};
}
export async function discoverReplacement(saved,state,selection,targetId,{now=Date.now(),discoverer=discover,env=process.env,fetcher=fetch,extract=extractLocal,segments=evidenceSegments,normalize=normalizeActivities}={}){
 const ctx=setup(saved,state,selection,targetId,now),plan=planFor(ctx);
 if(!plan.additionalDiscoveryRecommended)return {...plan,status:'saved_candidates_available',discoveryAttempted:0};
 const after=ctx.day.activities[ctx.index+1];
 const start=Math.max(ctx.q.departure,ctx.target.start),end=Math.min(ctx.day.end,after?after.start-(ctx.prefs?.minGapMinutes??0):ctx.day.end);
 if(end<=start)return {...plan,status:'no_search_window',discoveryAttempted:0};
 // Send only destination/date/window and broad interest tags, not exact
 // current position, booking details, child ages or other private facts.
 const input={destination:saved.input.destination,startDate:ctx.day.date,endDate:ctx.day.date,preferences:'أنشطة بديلة محلية متنوعة في النافذة المحددة؛ تحقق من مواعيد التشغيل والموقع الفعلي والمدة. لا تفترض القرب من المسافر.',interests:ctx.prefs?.interests??[],uncoveredDates:[ctx.day.date],coverageGaps:[{date:ctx.day.date,additionalActivityCount:1,additionalActivityMinutes:end-start}],replacementWindow:{startMinute:start,endMinute:end},excludedNames:ctx.records.map(c=>c.name).slice(0,100)};
 try{
  const report=await discoverer(input,{env,fetcher,profile:'supplement'});
  const blocks=segments(report),local=extract(blocks),r=normalize(local,blocks,input);
  const seen=new Set([...ctx.identities,...ctx.records.map(c=>identity(c.name,c.place))]),discoveries=[];
  for(const c of r.cards){const k=identity(c.name,c.place);if(seen.has(k)||discoveries.length>=6)continue;seen.add(k);discoveries.push({...c,id:'replacement-discovery-'+(discoveries.length+1),status:'cited_candidate',verification:'independent_source_check_pending',sourceReview:{status:'not_reviewed',independentOrganizerConfirmation:false}});}
  return {...plan,status:'replacement_discovery_review_required',providerRequests:1,discoveryAttempted:1,discoveries,searchCalls:report.searchCalls??null,usage:report.usage??null,unparsedBlocks:local.unparsed.length,note:'مرشحات اكتشاف فقط، تحتاج مراجعة المصدر والتشغيل والموقع والطقس والمسار قبل إدراجها.'};
 }catch(e){return {...plan,status:'replacement_discovery_failed',providerRequests:1,discoveryAttempted:1,code:typeof e?.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'REPLACEMENT_DISCOVERY_FAILED'};}
}
