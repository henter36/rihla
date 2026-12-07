// Replacement candidates must come from the same reviewed research draft.
// No provider calls or promotion of conditional/unverified activity windows.
import {activityPolicy} from './research-activity-preferences.mjs';
import {geographicPoints,straightLineMeters} from './research-geography.mjs';
import {localInstant} from './research-transport.mjs';
import {assess} from '../core/dist/engine.js';
const fail=code=>Object.assign(Error(code),{code,status:409});
const locked=a=>a.fixed||a.completed||a.bookingKey;
const minute=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x)?Number(x.slice(0,2))*60+Number(x.slice(3)):null;
const norm=x=>x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const key=(name,place)=>JSON.stringify([norm(name),norm(place)]);
export function replacementOptions(trip,activityId,records,preferences,options={}){
 const day=trip.days.find(d=>d.activities.some(a=>a.id===activityId)),old=day?.activities.find(a=>a.id===activityId);
 if(!old)throw fail('EDIT_ACTIVITY_NOT_FOUND');
 if(locked(old))throw fail('EDIT_PROTECTED_ACTIVITY');
 return candidateOptions(trip,day,old,records,preferences,options);
}
export function completionOptions(trip,dayId,records,preferences,options={}){
 const day=trip.days.find(d=>d.id===dayId);
 if(!day)throw fail('EDIT_DAY_NOT_FOUND');
 return candidateOptions(trip,day,null,records,preferences,options);
}
function donorAllowed(c,donor,existing,day,old,now){
 if(!existing)return true;
 if(old||donor.id===day.id||locked(existing)||existing.provenance==='user_added'||donor.activities.length<2)return false;
 if(donor.activeResume||donor.activities.some(a=>a.completed)||Date.parse(localInstant(donor.date,donor.start,donor.zone))<=now)return false;
 return existing.title===c.name&&existing.place===c.place&&existing.duration===c.planningVisitMinutes;
}
function candidateWindow(c,day,scheduled,existing){
 if(scheduled.some(a=>a.id!==existing?.id&&key(a.title,a.place)===key(c.name,c.place)))return null;
 if(c.status!=='tentative_review_window'||c.issues?.length||c.sourceReview?.identityReviewRequired||c.sourceReview?.conflicts?.length)return null;
 if(!c.sourceReview?.eligibleDates?.includes(day.date)||c.sourceReview?.excludedDates?.includes(day.date))return null;
 const w=c.planningWindows?.[day.date],lo=minute(w?.start),hi=minute(w?.end),duration=c.planningVisitMinutes;
 if(lo===null||hi===null||!Number.isInteger(duration)||duration<1||duration>1440||hi-lo<duration)return null;
 if(c.planningWindowBasis==='fixed_session'&&hi-lo!==duration)return null;
 return {lo,hi,duration};
}
function placementChoices(c,day,old,others,{lo,hi,duration},{reserve,gap,policy,points}){
  // Preserve every other activity and use the same planning reserves as generation.
  const bounds={earliest:Math.max(lo,day.start+reserve),latest:Math.min(hi,day.end-reserve)};
  let cursor=bounds.earliest;const choices=[];
  function offer(end,prev,next){
   const latestStart=Math.min(end,bounds.latest)-duration;
   if(cursor>latestStart)return;
   const target=old?.start??cursor,start=Math.max(cursor,Math.min(target,latestStart)),activity={id:c.id,title:c.name,place:c.place,start,duration,...bounds,fixed:c.planningWindowBasis==='fixed_session'};
   if(policy?.dayReason({...day,activities:others},c,activity))return;
   const p=points.get(c.id),anchors=[prev,next].filter(Boolean).map(a=>points.get(a.id));
   const geo=p&&anchors.length&&anchors.every(Boolean)?Math.round(anchors.reduce((n,a)=>n+straightLineMeters(p,a),0)):null;
   choices.push({activity,geo,shift:Math.abs(start-target)});
  }
  let prev=null;
  for(const a of others){offer(a.start-gap,prev,a);cursor=Math.max(cursor,a.start+a.duration+gap);prev=a}
  offer(bounds.latest,prev,null);
  choices.sort((a,b)=>a.shift-b.shift);
  return choices;
}
function buildCandidateOption(trip,day,old,c,existing,donor,best,duration,decision){
  const next=structuredClone(trip),d=next.days.find(d=>d.id===day.id);
  if(existing){const source=next.days.find(x=>x.id===donor.id);source.activities=source.activities.filter(a=>a.id!==existing.id)}
  d.activities=d.activities.filter(a=>a.id!==old?.id);d.activities.push(best.activity);d.activities.sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id));next.routes=[];
  if(assess(next).some(i=>i.blocking&&i.code!=='ROUTE_UNVERIFIED'))return null;
  return {kind:existing?'move':'insert',fromDayId:donor?.id??null,fromDate:donor?.date??null,candidateId:c.id,name:c.name,place:c.place,start:best.activity.start,duration,earliest:best.activity.earliest,latest:best.activity.latest,shiftMinutes:best.shift,preferenceScore:decision?.score??0,neighborStraightLineMeters:best.geo,sourceUrls:[...new Set((c.fields??[]).map(f=>f.url).filter(u=>typeof u==='string'&&/^https:\/\//.test(u)))].slice(0,6),proposal:{baseRevision:trip.revision,next,issues:[],affected:existing?[donor.id,day.id]:[day.id],requiresRouteReview:true}};
}
function candidateOptions(trip,day,old,records,preferences,{now=Date.now(),reserve=30,rest=15,fixedCandidateIds=[],includeAll=false,allPlacements=false}={}){
 if(day.activeResume||day.activities.some(a=>a.completed)||Date.parse(localInstant(day.date,day.start,day.zone))<=now)throw fail('EDIT_ACTIVE_DAY_REQUIRED');
 const others=day.activities.filter(a=>a.id!==old?.id),scheduled=trip.days.flatMap(d=>d.activities);
 const fixedIds=new Set(fixedCandidateIds);
 const points=geographicPoints(records),policy=activityPolicy(records.map(c=>({...c,durationMinutes:c.planningVisitMinutes})),preferences);
 const gap=reserve+Math.max(rest,policy?.preferences.minGapMinutes??0),options=[];
 for(const c of records){
  const donor=trip.days.find(d=>d.activities.some(a=>a.id===c.id)),existing=donor?.activities.find(a=>a.id===c.id);
  if(fixedIds.has(c.id)&&c.planningWindowBasis!=='fixed_session')continue;
  if(!donorAllowed(c,donor,existing,day,old,now))continue;
  const window=candidateWindow(c,day,scheduled,existing);if(!window)continue;
  const {duration}=window;
  const decision=policy?.decisions.get(c.id);if(decision&&!decision.eligible)continue;
  const choices=placementChoices(c,day,old,others,window,{reserve,gap,policy,points});
  const offered=old&&allPlacements?choices:choices.slice(0,1);
  options.push(...offered.map(choice=>buildCandidateOption(trip,day,old,c,existing,donor,choice,duration,decision)).filter(Boolean));
 }
 // Unknown distance is never treated as a short route; rank primarily by
 // preferences and keeping the original timing.
 options.sort((a,b)=>Number(a.kind==='move')-Number(b.kind==='move')||b.preferenceScore-a.preferenceScore||a.shiftMinutes-b.shiftMinutes||(a.neighborStraightLineMeters??Infinity)-(b.neighborStraightLineMeters??Infinity)||a.candidateId.localeCompare(b.candidateId));
 return {dayId:day.id,replaced:old?{activityId:old.id,title:old.title,start:old.start,duration:old.duration}:null,options:includeAll?options:options.slice(0,6),canApprove:false,saved:false,routeRequests:0,note:'خيارات من نوافذ البحث المراجعة، لا تأكيد تشغيل أو توفر. النقل بين الأيام لا يفرغ يوم المصدر. المسافات الاسترشادية ليست مسارات. لا تغيير حتى القبول وإعادة مراجعة الانتقالات.'};
}

function withinGap(day,i,start,duration){
 const before=day.activities[i-1],after=day.activities[i+1];
 return start>=(before?before.start+before.duration:day.start)&&start+duration<=(after?.start??day.end);
}
// Reapply the same visit policy; never move a different activity or booking.
export function retimeReplacement(option,start,records,preferences,target=option.start){
 if(!Number.isSafeInteger(start)||option.kind!=='insert'||!Number.isInteger(option.earliest)||!Number.isInteger(option.latest)||start<option.earliest||start+option.duration>option.latest)return null;
 const next=structuredClone(option.proposal.next),day=next.days.find(d=>d.id===option.proposal.affected[0]),i=day?.activities.findIndex(a=>a.id===option.candidateId);
 if(i==null||i<0||option.proposal.affected.length!==1)return null;
 const old=day.activities[i];
 if(locked(old)||old.start!==option.start||old.duration!==option.duration||!withinGap(day,i,start,old.duration))return null;
 const c=records.find(r=>r.id===old.id);
 if(!c||c.planningWindowBasis==='fixed_session')return null;
 const window=candidateWindow(c,day,next.days.flatMap(d=>d.activities),old);
 if(!window||start<window.lo||start+old.duration>window.hi)return null;
 const policy=activityPolicy(records.map(r=>({...r,durationMinutes:r.planningVisitMinutes})),preferences),activity={...old,start};
 if(policy?.decisions.get(c.id)?.eligible===false||policy?.dayReason({...day,activities:day.activities.filter(a=>a.id!==old.id)},c,activity))return null;
 day.activities[i]=activity;
 if(assess(next).some(x=>x.blocking&&x.code!=='ROUTE_UNVERIFIED'))return null;
 return {...option,start,shiftMinutes:Math.abs(start-target),proposal:{...option.proposal,next}};
}
