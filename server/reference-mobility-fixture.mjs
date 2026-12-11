// Isolated synthetic reference v2 mobility projection. No dispatch,
// persistence, external evidence admission, route selection or HTTP activation.
// The caller supplies the model's explicit leg choice and estimates.
import {restoreConditionalReferencePlan} from './reference-draft-snapshot.mjs';
import {inspectReferenceSchedule} from './reference-plan-schedule-diagnostics.mjs';

const modes=['walk','bike','car','transit','taxi','rail','flight','ferry','other'];
const fail=()=>Object.assign(new Error('REFERENCE_MOBILITY_FIXTURE_INVALID'),{code:'REFERENCE_MOBILITY_FIXTURE_INVALID'});
const exact=(v,keys)=>v!=null&&typeof v==='object'&&!Array.isArray(v)&&
 Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const mode=v=>modes.includes(v);
const duration=v=>Number.isSafeInteger(v)&&v>=0;
const nullableText=v=>v===null||typeof v==='string';
const fact=basis=>({basis,verification:'unchecked',sourceIds:[],checkedAt:null});
function restoreCost(v){
 if(v===null)return null;
 // Only estimates admitted here. Published prices need a separate trusted
 // value-bound observation and freshness check, not a timestamp from a model.
 if(!exact(v,['amount','currency','unit','fetchedAt'])||!Number.isFinite(v.amount)||v.amount<0||
  typeof v.currency!=='string'||!/^[A-Z]{3}$/.test(v.currency)||
  !['person','party','vehicle','unknown'].includes(v.unit)||v.fetchedAt!==null){throw fail()}
 return {...v};
}
function restorePreference(v){
 if(v===undefined)return null;
 if(!exact(v,['kind','modes'])||!['prefer','require'].includes(v.kind)||
  !Array.isArray(v.modes)||!v.modes.length||!v.modes.every(value=>mode(value))||
  new Set(v.modes).size!==v.modes.length){throw fail()}
 return {kind:v.kind,modes:[...v.modes]};
}
function alternative(v){
 if(!exact(v,['mode','durationMinutes','cost','note'])||!mode(v.mode)||
  (v.durationMinutes!==null&&!duration(v.durationMinutes))||!nullableText(v.note)){throw fail()}
 const cost=restoreCost(v.cost);
 return {...v,cost,duration:fact(v.durationMinutes===null?'unknown':'model_estimate'),
  costEvidence:fact(cost===null?'unknown':'model_estimate')};
}
function proposal(v){
 if(!exact(v,['legId','mode','cost','alternatives'])||typeof v.legId!=='string'||!v.legId||
  !mode(v.mode)||!Array.isArray(v.alternatives)){throw fail()}
 const cost=restoreCost(v.cost),alternatives=v.alternatives.map(value=>alternative(value));
 const allModes=[v.mode,...alternatives.map(a=>a.mode)];
 if(new Set(allModes).size!==allModes.length){throw fail()}
 return {legId:v.legId,mode:v.mode,cost,costEvidence:fact(cost===null?'unknown':'model_estimate'),alternatives};
}
export function projectReferenceMobilityFixture(rawPlan,rawProposals,{mobility}={}){
 const plan=restoreConditionalReferencePlan(rawPlan),preference=restorePreference(mobility);
 if(inspectReferenceSchedule(plan).length||!Array.isArray(rawProposals)){throw fail()}
 const byId=new Map();
 for(const raw of rawProposals){
  const p=proposal(raw);
  if(byId.has(p.legId)){throw fail()}
  byId.set(p.legId,p);
 }
 const diagnostics=[];
 const days=plan.days.map(day=>({...day,legs:day.legs.map(leg=>{
  const p=byId.get(leg.id);
  if(!p){throw fail()}
  byId.delete(leg.id);
  // Choice, duration and time remain model-owned. In this bridge the model
  // must not contradict its original selected mode; bike is represented as
  // other in the v1 surrogate only, never in the v2 result.
  if(p.mode!==leg.mode&&!(leg.mode==='other'&&p.mode==='bike')){throw fail()}
  if(preference?.kind==='require'&&!preference.modes.includes(p.mode)){
   diagnostics.push({code:'REFERENCE_REQUIRED_MODE_CONFLICT',dayId:day.id,subjectId:leg.id});
  }
  return {...leg,mode:p.mode,cost:p.cost,costEvidence:p.costEvidence,alternatives:p.alternatives};
 })}));
 if(byId.size){throw fail()}
 return {plan:{...plan,version:2,days},diagnostics};
}
