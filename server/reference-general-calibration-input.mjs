// #603 general operator rehearsal only. The caller supplies the authenticated
// owner from server context, never a profile name or request-body owner.
// In-memory snapshots are NOT durable approval receipts or live dispatch grants.
import {createHash,randomUUID} from 'node:crypto';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {referenceWholeTaskDefinition} from './reference-whole-task-definition.mjs';
import {referencePlanRequestBody} from './providers.mjs';

const fail=code=>Object.assign(Error(code),{code});
const keys=(v,allowed)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k));
const label=v=>typeof v==='string'&&Boolean(v.trim());
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const freeze=v=>{
 if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v)}
 return v;
};
const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const validZone=v=>{
 if(!label(v))return false;
 try{new Intl.DateTimeFormat('en',{timeZone:v});return true}catch{return false}
};
function timestamp(v){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(v)||!validDate(v.slice(0,10)))return false;
 return v.slice(11,13)<'24'&&v.slice(14,16)<'60'&&v.slice(17,19)<'60'&&Number.isFinite(Date.parse(v));
}
function windowValid(v){
 return keys(v,['earliest','latest'])&&timestamp(v.earliest)&&timestamp(v.latest)&&Date.parse(v.earliest)<=Date.parse(v.latest);
}
function scenarioValid(s){
 if(!keys(s,['preferences','arrival','departure','returnCity','returnArrivalDate','returnArrivalZone','totalBudget','dateLineCrossing']))return false;
 if(s.preferences!==undefined&&!label(s.preferences))return false;
 if(s.returnCity!==undefined&&!label(s.returnCity))return false;
 if(s.dateLineCrossing!==undefined&&typeof s.dateLineCrossing!=='boolean')return false;
 if(s.arrival!==undefined&&!windowValid(s.arrival))return false;
 if(s.departure!==undefined&&!windowValid(s.departure))return false;
 if(s.returnArrivalDate!==undefined&&!validDate(s.returnArrivalDate))return false;
 if(s.returnArrivalZone!==undefined&&!validZone(s.returnArrivalZone))return false;
 const b=s.totalBudget;
 return b===undefined||(keys(b,['amount','currency'])&&typeof b.amount==='number'&&Number.isFinite(b.amount)&&b.amount>=0&&/^[A-Z]{3}$/.test(b.currency??''));
}
function contractGaps(modelInput,scenario){
 const gaps=[];
 if(modelInput.origin===null)gaps.push('ORIGIN_UNRESOLVED_V3');
 if(scenario?.returnCity&&scenario.returnCity.trim()!==modelInput.origin)gaps.push('DIFFERENT_RETURN_CITY_V3');
 if(scenario?.dateLineCrossing===true)gaps.push('DATE_LINE_NOT_PROVEN');
 return gaps;
}
function buildPreview(input,{model,runId}){
 const {travelerScenario,...form}=input;
 if(Object.hasOwn(form,'consent')||(travelerScenario!==undefined&&!scenarioValid(travelerScenario)))throw fail('GENERAL_CALIBRATION_INPUT_INVALID');
 if(travelerScenario?.arrival&&travelerScenario?.departure&&Date.parse(travelerScenario.arrival.earliest)>Date.parse(travelerScenario.departure.latest))throw fail('GENERAL_CALIBRATION_INPUT_INVALID');
 const {modelInput,tripDays,ownedAppointments}=referenceWholeInput(form,{rehearsal:true});
 const {task,strategy,version,fingerprint,...definition}=referenceWholeTaskDefinition();
 const gaps=contractGaps(modelInput,travelerScenario);
 const requestBody=gaps.length?null:referencePlanRequestBody({...modelInput,ownedAppointments,...(travelerScenario===undefined?{}:{travelerScenario})},{...definition,tripDays},model);
 return freeze({mode:'rehearsal',runId,requestId:form.requestId,input:structuredClone(input),
  status:gaps.length?'needs_contract':'preview',contractGaps:gaps,inputFingerprint:hash(input),
  taskIdentity:{task,strategy,version,fingerprint},requestBody,requestFingerprint:requestBody===null?null:hash(requestBody),
  networkExecuted:false,dispatchApproved:false});
}
// No provider, environment credential, HTTP registration, or dispatch entry.
// Finalize is rehearsal-only; a later live operator must use independent durable
// authority and a new review of the exact immutable input and request bytes.
export function createGeneralCalibrationPreviewStore({model}){
 if(!label(model))throw fail('GENERAL_CALIBRATION_MODEL_REQUIRED');
 const sessions=new Map();
 function createSession(ownerId){
  if(!label(ownerId))throw fail('GENERAL_CALIBRATION_OWNER_REQUIRED');
  const requestId=randomUUID(),runId=randomUUID();
  sessions.set(requestId,{ownerId,runId,final:null});
  return freeze({mode:'rehearsal',requestId,runId});
 }
 function sessionFor(ownerId,input){
  const session=sessions.get(input?.requestId);
  if(!session||session.ownerId!==ownerId)throw fail('GENERAL_CALIBRATION_SESSION_NOT_FOUND');
  return session;
 }
 function preview(ownerId,input){
  const session=sessionFor(ownerId,input);
  if(session.final){
   if(session.final.inputFingerprint!==hash(input))throw fail('GENERAL_CALIBRATION_INPUT_LOCKED');
   return session.final;
  }
  return buildPreview(input,{model,runId:session.runId});
 }
 function finalize(ownerId,input){
  const session=sessionFor(ownerId,input);
  session.final=preview(ownerId,input);
  return session.final;
 }
 return {createSession,preview,finalize};
}
