// Along-route insertion: compare one existing gap, never mutate or approve.
import {createHash} from 'node:crypto';
import {validateCoreTrip} from './trip-model.mjs';
import {activityPolicy,normalizeActivityPreferences} from './research-activity-preferences.mjs';
import {normalizePreferences,rankTransportOptions} from './research-preferences.mjs';
import {localInstant,transitTimeline} from './research-transport.mjs';
import {computeRoute} from './providers.mjs';
import {coordinates} from './routing-point.mjs';
const fail=code=>Object.assign(Error(code),{code});
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const str=x=>typeof x==='string'&&x.trim().length>0&&x.length<=500;
const int=(x,a,b)=>Number.isInteger(x)&&x>=a&&x<=b;
const minute=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x)?Number(x.slice(0,2))*60+Number(x.slice(3)):null;
const identity=(name,place)=>JSON.stringify([name,place].map(x=>String(x??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()));
const MIN=60000,DAY=1440*MIN;
const safeCode=e=>typeof e?.code==='string'&&/^[A-Z_]{1,70}$/.test(e.code)?e.code:'DETOUR_ROUTE_FAILED';
export const DETOUR_LIMITS=Object.freeze({candidates:6,routeRequests:13,bufferMinutes:5,maxRecords:100,notFinancialCap:true});
function setup(saved,dayId,gapIndex,now){
 const preview=saved?.result?.preview,trip=validateCoreTrip(preview?.trip),day=trip.days.find(d=>d.id===dayId),records=saved?.result?.activities;
 if(!day||!int(gapIndex,0,day.activities.length)||!Number.isFinite(now)||!Array.isArray(records)||records.length>DETOUR_LIMITS.maxRecords||records.some(c=>!str(c?.id)||!str(c.name)||!str(c.place))||new Set(records.map(c=>c.id)).size!==records.length)throw fail('DETOUR_INPUT_INVALID');
 if(day.activities.some(a=>a.completed))throw fail('ACTIVE_DAY_REPLAN_REQUIRED');
 let end=day.start;
 for(const a of day.activities){if(a.start<end||a.start+a.duration>day.end||a.start<(a.earliest??day.start)||a.start+a.duration>(a.latest??day.end))throw fail('DETOUR_DAY_CONFLICT');end=a.start+a.duration;}
 const before=day.activities[gapIndex-1],after=day.activities[gapIndex];
 const departure=before?before.start+before.duration:day.start,deadline=after?after.start:day.end;
 if(!int(departure,0,1439)||!int(deadline,departure,1439))throw fail('DETOUR_WINDOW_INVALID');
 const from=before?.place??day.startPlace,to=after?.place??day.endPlace;
 const at=m=>Date.parse(localInstant(day.date,m,day.zone));
 if(at(departure)<=now)throw fail('DETOUR_DEPARTURE_NOT_FUTURE');
 if(at(deadline)-at(departure)!==(deadline-departure)*MIN)throw fail('DETOUR_CLOCK_TRANSITION_UNSUPPORTED');
 const prefs=normalizeActivityPreferences(preview.activityPreferences??saved.input?.activityPreferences);
 const facts=activityPolicy(records.map(c=>({id:c.id,name:c.name,place:c.place,durationMinutes:c.planningVisitMinutes})),prefs??{});
 const stored=new Map((preview.activityPreferenceDecisions??[]).map(d=>[d.id,d]));
 const used=trip.days.flatMap(d=>d.activities),usedIds=new Set(used.map(a=>a.id)),usedNames=new Set(used.map(a=>identity(a.title,a.place)));
 const fingerprint=createHash('sha256').update(JSON.stringify([trip,dayId,gapIndex,records,preview.activityPreferences??saved.input?.activityPreferences??null,preview.activityPreferenceDecisions??[]])).digest('hex');
 return {trip,day,gapIndex,before,after,departure,deadline,from,to,at,prefs,facts,stored,records,usedIds,usedNames,fingerprint};
}
function evaluate(c,q){
 const {day,before,after,departure,deadline,prefs,stored,facts}=q;
 const reasons=[],warnings=['ORGANIZER_AVAILABILITY_RECHECK_REQUIRED','ACCESS_AND_WEATHER_RECHECK_REQUIRED'];
 const reviewed=c.sourceReview,w=c.planningWindows?.[day.date],lo=minute(w?.start),hi=minute(w?.end),duration=c.planningVisitMinutes;
 if(c.status!=='tentative_review_window'||c.issues?.length||reviewed?.identityReviewRequired||reviewed?.conflicts?.length||reviewed?.excludedDates?.includes(day.date)||!reviewed?.eligibleDates?.includes(day.date)||lo===null||hi===null||hi<=lo)reasons.push('REVIEWED_DATE_WINDOW_REQUIRED');
 if(!int(duration,1,1440))reasons.push('VISIT_DURATION_REQUIRED');
 const gap=prefs?.minGapMinutes??0,earliest=Math.max(departure+(before?gap:0),lo??deadline),latest=Math.min(deadline-(after?gap:0),hi??0);
 if(int(duration,1,1440)&&earliest+duration>latest)reasons.push('INSUFFICIENT_TIME_WINDOW');
 const decision=stored.get(c.id)??facts.decisions.get(c.id);
 if(prefs){
  if(!decision?.eligible)reasons.push(...(decision?.reasons??['PREFERENCE_EVIDENCE_REQUIRED']));
  if(prefs.excludedActivityIds.includes(c.id))reasons.push('USER_EXCLUDED_ACTIVITY');
  if(prefs.maxVisitMinutes!==null&&duration>prefs.maxVisitMinutes)reasons.push('VISIT_DURATION_LIMIT');
  if(prefs.maxDailyActivities!==null&&day.activities.length+1>prefs.maxDailyActivities)reasons.push('DAILY_ACTIVITY_COUNT_LIMIT');
  if(prefs.maxDailyVisitMinutes!==null&&day.activities.reduce((n,a)=>n+a.duration,0)+duration>prefs.maxDailyVisitMinutes)reasons.push('DAILY_VISIT_MINUTES_LIMIT');
  if(prefs.dailyAdmissionBudget){
   const prices=[...day.activities.map(a=>stored.get(a.id)?.partyAdmissionEstimate),decision?.partyAdmissionEstimate];
   if(prices.some(p=>!p||p.currency!==prefs.dailyAdmissionBudget.currency||typeof p.amount!=='number'||!Number.isFinite(p.amount)||p.amount<0))reasons.push('PARTY_ADMISSION_ESTIMATE_UNKNOWN');
   else if(prices.reduce((n,p)=>n+p.amount,0)>prefs.dailyAdmissionBudget.amount+1e-8)reasons.push('DAILY_ADMISSION_BUDGET_LIMIT');
   warnings.push('ACTUAL_COST_UNVERIFIED');
  }
 }
 // Cite only already associated links. Do not mark source authority as confirmed.
 const sources=[...new Set([...(c.fields??[]),...(reviewed?.observations??[]).flatMap(o=>o.sources??[])].map(s=>s.url).filter(u=>{try{const p=new URL(u);return p.protocol==='https:'&&!p.username&&!p.password}catch{return false}}))].slice(0,8);
 return {id:c.id,name:c.name,originalName:c.identity?.originalName??c.name,place:c.place,durationMinutes:duration??null,window:lo!==null&&hi!==null?{start:w.start,end:w.end}:null,earliest,latest,score:decision?.score??0,tags:decision?.tags??[],reportedPartyAdmission:decision?.partyAdmissionEstimate??null,sources,reasons:[...new Set(reasons)],warnings:[...new Set([...warnings,...(decision?.warnings??[])])],availabilityConfirmed:false};
}
function shortlist(q){
 const all=q.records.filter(c=>!q.usedIds.has(c.id)&&!q.usedNames.has(identity(c.name,c.place))).map(c=>evaluate(c,q));
 const ready=all.filter(c=>!c.reasons.length).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)),selected=[],tags=new Set(),identities=new Set();
 // Prefer new interest categories on equal score, never infer popularity.
 while(ready.length&&selected.length<DETOUR_LIMITS.candidates){
  const best=ready[0].score;
  const i=ready.findIndex(c=>c.score===best&&!identities.has(identity(c.name,c.place))&&c.tags.some(t=>!tags.has(t)));
  const c=ready.splice(i<0?0:i,1)[0],k=identity(c.name,c.place);
  if(identities.has(k))continue;
  selected.push(c);identities.add(k);c.tags.forEach(t=>tags.add(t));
 }
 return {status:'detour_time_candidates',tripId:q.trip.id,baseRevision:q.trip.revision,fingerprint:q.fingerprint,dayId:q.day.id,date:q.day.date,gapIndex:q.gapIndex,departure:q.departure,deadline:q.deadline,from:{label:q.from,activityId:q.before?.id??null},to:{label:q.to,activityId:q.after?.id??null},candidates:selected,withheld:all.filter(c=>c.reasons.length),eligibleNotShown:all.filter(c=>!c.reasons.length).length-selected.length,routeRequests:0,canApprove:false,budget:DETOUR_LIMITS,note:'ترشيح زمني فقط، لا إثبات للقرب أو التوفر. كل المواعيد الحالية محفوظة.'};
}
export function detourPlan(saved,dayId,gapIndex,{now=Date.now()}={}){
 return shortlist(setup(saved,dayId,gapIndex,now));
}
function stop(x,label){
 if(!only(x,['label','placeId','point','confirmed'])||x.label!==label||x.confirmed!==true)throw fail('DETOUR_PLACE_CONFIRMATION_REQUIRED');
 const p=coordinates(x.point);
 if(x.point!==undefined){if(!p||x.placeId!==undefined)throw fail('DETOUR_PLACE_CONFIRMATION_REQUIRED');return {point:p,key:JSON.stringify(['point',p.latitude,p.longitude])}}
 if(typeof x.placeId!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(x.placeId))throw fail('DETOUR_PLACE_CONFIRMATION_REQUIRED');
 return {placeId:x.placeId,key:JSON.stringify(['placeId',x.placeId])};
}
export async function previewDetours(saved,dayId,gapIndex,selection,{now=Date.now(),clock=Date.now,route=computeRoute,env=process.env,fetcher=fetch}={}){
 const q=setup(saved,dayId,gapIndex,now),plan=shortlist(q);
 if(!only(selection,['fingerprint','mode','maxExtraTravelMinutes','transportPreferences','from','to','candidates'])||selection.fingerprint!==q.fingerprint||!['walk','transit'].includes(selection.mode)||!int(selection.maxExtraTravelMinutes,0,180)||!Array.isArray(selection.candidates)||selection.candidates.length<1||selection.candidates.length>DETOUR_LIMITS.candidates)throw fail('DETOUR_SELECTION_INVALID');
 const mode=selection.mode,prefs=normalizePreferences(selection.transportPreferences);
 // No car/taxi fallback. Preserve explicit mode, compare like with like.
 if(mode==='transit'&&q.at(q.departure)>now+100*DAY)throw fail('TRANSIT_DATE_OUT_OF_RANGE');
 const from=stop(selection.from,q.from),to=stop(selection.to,q.to),seen=new Set();
 const chosen=selection.candidates.map(x=>{
  if(!only(x,['id','name','stop'])||seen.has(x.id))throw fail('DETOUR_CANDIDATE_INVALID');
  const c=plan.candidates.find(c=>c.id===x.id&&c.name===x.name);
  if(!c)throw fail('DETOUR_CANDIDATE_INVALID');
  seen.add(c.id);return {c,stop:stop(x.stop,c.place)};
 });
 let requests=0;const cache=new Map();
 const expires=clock()+10*MIN;
 async function leg(a,b,departure){
  if(clock()>=expires)throw fail('DETOUR_REVIEW_EXPIRED');
  if(!int(departure,0,1439)||departure>q.deadline)throw fail('DETOUR_DEPARTURE_INVALID');
  const departureTime=localInstant(q.day.date,departure,q.day.zone),ms=Date.parse(departureTime);
  if(ms<=now||ms<=clock())throw fail('DETOUR_DEPARTURE_NOT_FUTURE');
  if(a.key===b.key)return {mode:'same_confirmed_endpoint',departure,arrival:departure,elapsed:0,bufferMinutes:0,distanceMeters:0,transit:null};
  const key=JSON.stringify([a.key,b.key,mode,mode==='transit'?departureTime:null]);
  if(!cache.has(key)){
   if(requests>=DETOUR_LIMITS.routeRequests)throw fail('DETOUR_ROUTE_BUDGET');
   requests++;
   cache.set(key,Promise.resolve().then(()=>route({...(a.point?{originPoint:a.point}:{originPlaceId:a.placeId}),...(b.point?{destinationPoint:b.point}:{destinationPlaceId:b.placeId}),mode,...(mode==='transit'?{departureTime}:{})},{env,fetcher})));
  }
  const r=await cache.get(key);
  if(clock()>=expires||ms<=clock())throw fail('DETOUR_REVIEW_EXPIRED');
  if(r?.status!=='provider_response'||r.source!=='Google Maps'||!int(r.durationMinutes,0,1440))throw fail('INVALID_ROUTE_RESULT');
  const transit=mode==='transit'?transitTimeline(r,departureTime,q.day):null;
  const arrivalMs=(transit?.arrivalMs??ms+r.durationMinutes*MIN)+DETOUR_LIMITS.bufferMinutes*MIN;
  const arrival=departure+Math.ceil((arrivalMs-ms)/MIN);
  if(!int(arrival,departure,1439)||arrival>q.deadline||q.at(arrival)-ms!==(arrival-departure)*MIN)throw fail('DETOUR_ARRIVAL_CONFLICT');
  const option={mode,status:'available_estimate',departure,arrival,durationMinutes:r.durationMinutes,distanceMeters:int(r.distanceMeters,0,100000000)?r.distanceMeters:null,bufferMinutes:DETOUR_LIMITS.bufferMinutes,transit};
  const ranking=rankTransportOptions([option],prefs);
  if(!ranking.best)throw fail(ranking.options[0]?.reason??'DETOUR_TRANSPORT_PREFERENCE_BLOCKED');
  return {...option,elapsed:arrival-departure,metrics:ranking.best.metrics};
 }
 let baseline;
 try{baseline=await leg(from,to,q.departure)}catch(e){return {...plan,status:'detour_baseline_unavailable',routeRequests:requests,baseline:null,options:[],issues:[safeCode(e)]}}
 const options=[];
 for(const {c,stop:via} of chosen){
  try{
   const outbound=await leg(from,via,q.departure),start=Math.max(c.earliest,outbound.arrival),finish=start+c.durationMinutes;
   if(finish>c.latest)throw fail('DETOUR_VISIT_WINDOW_CONFLICT');
   const onward=await leg(via,to,finish);
   if(onward.arrival>q.deadline)throw fail('DETOUR_NEXT_APPOINTMENT_CONFLICT');
   const extra=outbound.elapsed+onward.elapsed-baseline.elapsed;
   if(Math.max(0,extra)>selection.maxExtraTravelMinutes)throw fail('DETOUR_LIMIT_EXCEEDED');
   const activity={id:c.id,title:c.name,place:c.place,start,duration:c.durationMinutes,earliest:c.earliest,latest:c.latest};
   const proposedTrip={...q.trip,routes:[],days:q.trip.days.map(d=>d.id===q.day.id?{...d,activities:[...d.activities.slice(0,q.gapIndex),activity,...d.activities.slice(q.gapIndex)]}:d)};
   options.push({...c,status:'tentative_gap_route_preview',extraTravelMinutes:extra,visitStart:start,visitEnd:finish,arrivalAtNext:onward.arrival,remainingSlackMinutes:q.deadline-onward.arrival,outbound,onward,proposedTrip,routeReviewedForGapOnly:true,canApprove:false});
  }catch(e){options.push({...c,status:'withheld',issues:[safeCode(e)],extraTravelMinutes:null,proposedTrip:null,canApprove:false});}
 }
 options.sort((a,b)=>Number(b.status==='tentative_gap_route_preview')-Number(a.status==='tentative_gap_route_preview')||b.score-a.score||(a.extraTravelMinutes??Infinity)-(b.extraTravelMinutes??Infinity)||a.id.localeCompare(b.id));
 return {...plan,status:'detour_comparison_preview',routeRequests:requests,baseline,options,note:'مقارنة انتقال واحد بالوسيلة نفسها، والوقت الإضافي يشمل هامش كل انتقال لا مدة الزيارة. لا تحقق لبقية اليوم أو لتوفر النشاط أو سعره أو مدخل الموقع؛ لا اعتماد أو حفظ.'};
}
