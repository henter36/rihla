// Candidate for a versioned observed reference view. No ledger integration,
// HTTP registration or change to the existing version-3 draft validator.
// Preparation is exclusively from a schema-checked model result and trusted
// independent observations. Restoration checks shape and source consistency;
// it is not a substitute for establishing the original evidence provenance.
import {projectObservedReferenceView} from './reference-observed-view.mjs';
import {restoreConditionalReferencePlan} from './reference-draft-snapshot.mjs';

const fail=()=>Object.assign(new Error('REFERENCE_OBSERVED_SNAPSHOT_INVALID'),{code:'REFERENCE_OBSERVED_SNAPSHOT_INVALID'});
const label=value=>typeof value==='string'&&value.trim().length>0;
const stamp=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
const exact=(value,keys)=>value!=null&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
function sourceCatalog(sources){
 if(!Array.isArray(sources)){throw fail()}
 const catalog=new Map();
 for(const s of sources){
  if(!exact(s,['id','url','title','retrievedAt'])||!label(s.id)||!label(s.title)||!stamp(s.retrievedAt)||catalog.has(s.id)){throw fail()}
  let url;
  try{url=new URL(s.url)}catch{throw fail()}
  if(typeof s.url!=='string'||url.protocol!=='https:'||url.username||url.password){throw fail()}
  catalog.set(s.id,s);
 }
 return catalog;
}
function uncheckedFact(fact,ctx){
 if(!exact(fact,['basis','verification','sourceIds','checkedAt'])){throw fail()}
 if(fact.verification==='unchecked'){return fact}
 if(fact.basis!=='source_reported'||!['supported','conflicting'].includes(fact.verification)||
  !stamp(fact.checkedAt)||!Array.isArray(fact.sourceIds)||!fact.sourceIds.length||
  new Set(fact.sourceIds).size!==fact.sourceIds.length){throw fail()}
 for(const id of fact.sourceIds){
  const source=ctx.catalog.get(id);
  if(!source||source.retrievedAt>fact.checkedAt){throw fail()}
  ctx.used.add(id);
 }
 return {...fact,verification:'unchecked',sourceIds:[],checkedAt:null};
}
function uncheckedPlace(place,ctx){
 if(place==null){throw fail()}
 return {...place,identity:uncheckedFact(place.identity,ctx),location:uncheckedFact(place.location,ctx)};
}
function validWindow(visit){
 if(visit.openingStart===null&&visit.openingEnd===null){return true}
 return visit.hours.verification==='supported'&&Number.isSafeInteger(visit.openingStart)&&
  Number.isSafeInteger(visit.openingEnd)&&visit.openingStart>=0&&visit.openingEnd<=1440&&visit.openingStart<visit.openingEnd;
}
function uncheckedVisit(visit,ctx){
 if(visit==null||visit.place==null||visit.hours==null||!validWindow(visit)){throw fail()}
 const place=uncheckedPlace(visit.place,ctx),dateEvidence=uncheckedFact(visit.dateEvidence,ctx),hours=uncheckedFact(visit.hours,ctx);
 if(visit.kind==='event'){
  if(visit.place.identity.verification!=='supported'||visit.dateEvidence.verification!=='supported'||
   visit.place.location.verification==='conflicting'||visit.hours.verification==='conflicting'||
   (visit.openingStart!==null&&(visit.start<visit.openingStart||visit.start+visit.durationMinutes>visit.openingEnd))){throw fail()}
 }
 // Only identity, location, date and hours may carry source support in this
 // version. The legacy validator below still rejects price, availability,
 // route or duration verification, unknown fields and raw quotes.
 return {...visit,kind:visit.kind==='event'?'place':visit.kind,place,dateEvidence,hours,openingStart:null,openingEnd:null};
}
function uncheckedOption(option,ctx){
 if(option==null){throw fail()}
 return {...option,place:uncheckedPlace(option.place,ctx),dateEvidence:uncheckedFact(option.dateEvidence,ctx)};
}
function validatePlan(plan){
 if(plan==null||!Array.isArray(plan.days)||!Array.isArray(plan.issues)){throw fail()}
 const ctx={catalog:sourceCatalog(plan.sources),used:new Set()};
 const days=plan.days.map(day=>{
  if(day==null||!Array.isArray(day.visits)||!Array.isArray(day.preliminaryOptions)){throw fail()}
  return {...day,visits:day.visits.map(v=>uncheckedVisit(v,ctx)),preliminaryOptions:day.preliminaryOptions.map(o=>uncheckedOption(o,ctx))};
 });
 const issues=plan.issues.map(issue=>issue?.code==='EVENT_REVIEW_REQUIRED'?{...issue,code:'EVENT_DATE_UNVERIFIED'}:issue);
 restoreConditionalReferencePlan({...plan,days,issues,sources:[]});
 if(ctx.used.size!==ctx.catalog.size){throw fail()}
 return structuredClone(plan);
}
export function restoreObservedReferenceSnapshot(raw){
 if(!exact(raw,['version','kind','referencePlan'])||raw.version!==1||raw.kind!=='reference_observed_candidate'){throw fail()}
 return {version:1,kind:raw.kind,referencePlan:validatePlan(raw.referencePlan)};
}
export function prepareObservedReferenceSnapshot(result,evidence){
 const view=projectObservedReferenceView(result,evidence);
 if(view.status!=='reference_observed_view'){throw fail()}
 return restoreObservedReferenceSnapshot({version:1,kind:'reference_observed_candidate',referencePlan:view.plan});
}
