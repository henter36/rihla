// Offline evidence projection: trusted observations are supplied by the
// caller, not extracted from model quotes. This is a view, NOT a stored
// version-3 draft or permission to book. Preserve the original schedule.
import {projectReferenceFact} from './reference-fact-projection.mjs';
import {projectUnverifiedReferenceDraft} from './reference-draft-projection.mjs';

const fail=()=>Object.assign(new Error('REFERENCE_OBSERVATIONS_INVALID'),{code:'REFERENCE_OBSERVATIONS_INVALID'});
const label=value=>typeof value==='string'&&value.trim().length>0;
function timestamp(value){return typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value}
function safeUrl(value){
 if(!label(value))return false;
 try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password}catch{return false}
}
export function referenceVisitIdentity(visit){
 return JSON.stringify([visit.title,visit.place.name,visit.place.address]);
}
function evidenceContext(sources,observations,now){
 if(!Array.isArray(sources)||!Array.isArray(observations)||!timestamp(now)){throw fail()}
 const catalog=new Map();
 for(const source of sources){
  if(!label(source?.id)||catalog.has(source.id)||!safeUrl(source.url)||!label(source.title)||
   !timestamp(source.retrievedAt)||source.retrievedAt>now){throw fail()}
  const {id,url,title,retrievedAt}=source;
  catalog.set(id,{id,url,title,retrievedAt});
 }
 const rows=observations.filter(row=>row?.basis==='source_reported'&&catalog.has(row.sourceId)&&
  timestamp(row.checkedAt)&&row.checkedAt<=now&&catalog.get(row.sourceId).retrievedAt<=row.checkedAt);
 return {catalog,rows,used:new Set()};
}
function fact(ctx,day,visit,field,value,claim){
 const projected=projectReferenceFact({subjectId:visit.id,identity:referenceVisitIdentity(visit),
  date:day.date,field,value,basis:claim.basis},ctx.rows);
 for(const id of projected.sourceIds){ctx.used.add(id)}
 return projected;
}
function observeVisit(ctx,day,visit,base){
 const identity=fact(ctx,day,visit,'identity',visit.place.name,visit.place.identity);
 const location=fact(ctx,day,visit,'location',visit.place.address,visit.place.location);
 const dateEvidence=fact(ctx,day,visit,'date',day.date,visit.dateEvidence);
 const validWindow=Number.isSafeInteger(visit.openingStart)&&Number.isSafeInteger(visit.openingEnd)&&
  visit.openingStart>=0&&visit.openingEnd<=1440&&visit.openingStart<visit.openingEnd;
 const hours=fact(ctx,day,visit,'hours',validWindow?{start:visit.openingStart,end:visit.openingEnd}:null,visit.hours);
 const supportedWindow=hours.verification==='supported'&&validWindow;
 return {...base,place:{...base.place,identity,location},dateEvidence,hours,
  openingStart:supportedWindow?visit.openingStart:null,openingEnd:supportedWindow?visit.openingEnd:null};
}
function retainEvent(visit){
 if(visit.place.identity.verification!=='supported'||visit.dateEvidence.verification!=='supported'||
  visit.place.location.verification==='conflicting'||visit.hours.verification==='conflicting'){return false}
 // Missing opening hours or street address alone must not remove a dated
 // event with supported identity and date. The whole view stays conditional.
 return visit.openingStart===null||(visit.start>=visit.openingStart&&
  visit.start+visit.durationMinutes<=visit.openingEnd);
}
function projectDay(ctx,day){
 // Use existing no-evidence projection on one visit at a time for its
 // conservative fields. The whole-day projection below owns route removal.
 const observed=day.visits.map(visit=>{
  const asPlace={...visit,kind:visit.kind==='event'?'place':visit.kind};
  const {plan}=projectUnverifiedReferenceDraft({result:'plan',days:[{...day,visits:[asPlace],legs:[],preliminaryOptions:[]}]});
  return observeVisit(ctx,day,visit,{...plan.days[0].visits[0],kind:visit.kind});
 });
 const retained=new Set(observed.filter(v=>v.kind==='event'&&retainEvent(v)).map(v=>v.id));
 const normalized={...day,visits:day.visits.map(v=>retained.has(v.id)?{...v,kind:'place'}:v)};
 const {plan}=projectUnverifiedReferenceDraft({result:'plan',days:[normalized]});
 const projected=plan.days[0],byId=new Map(observed.map(v=>[v.id,v]));
 const options=projected.preliminaryOptions.map(option=>{
  const visit=byId.get(option.id);
  if(!visit||visit.kind!=='event'){return option}
  return {...option,place:visit.place,dateEvidence:visit.dateEvidence,
   reason:'تحتاج الفعالية إلى مراجعة الهوية أو التاريخ أو وقت الزيارة'};
 });
 const issues=plan.issues.map(issue=>issue.code==='EVENT_DATE_UNVERIFIED'&&byId.get(issue.activityId)?.dateEvidence.verification==='supported'?
  {...issue,code:'EVENT_REVIEW_REQUIRED',note:'التاريخ مدعوم، لكن هوية الفعالية أو وقت الزيارة يحتاج مراجعة'}:issue);
 return {day:{...projected,visits:projected.visits.map(v=>byId.get(v.id)),preliminaryOptions:options},issues};
}
export function projectObservedReferenceView(result,{sources,observations,now}={}){
 if(result.result==='needs_input'){return projectUnverifiedReferenceDraft(result)}
 const ctx=evidenceContext(sources,observations,now),days=[],issues=[];
 for(const day of result.days){
  const projected=projectDay(ctx,day);
  days.push(projected.day);issues.push(...projected.issues);
 }
 return {status:'reference_observed_view',plan:{version:1,strategy:'reference_model',days,
  sources:[...ctx.used].map(id=>ctx.catalog.get(id)),readiness:'conditional',issues}};
}
