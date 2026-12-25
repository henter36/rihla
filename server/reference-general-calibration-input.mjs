// #603 general operator rehearsal only. The caller supplies the authenticated
// owner from server context, never a profile name or request-body owner.
// In-memory snapshots are NOT durable approval receipts or live dispatch grants.
import {randomUUID} from 'node:crypto';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {referenceGeneralTaskDefinition} from './reference-general-task-definition.mjs';
import {canonicalInput,inputFingerprint} from './reference-general-input-canonical.mjs';
import {validDate,timestamp,travelDatesValid,travelAppointmentsValid} from './reference-general-travel-dates.mjs';
import {jsonHash} from './reference-general-rehearsal-record.mjs';
import {referencePlanRequestBody} from './providers.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const keys=(v,allowed)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k));
const label=v=>typeof v==='string'&&Boolean(v.trim());
const freeze=v=>{
 if(v&&typeof v==='object'){Object.values(v).forEach(value=>freeze(value));Object.freeze(v)}
 return v;
};
const validZone=v=>{
 if(!label(v))return false;
 try{new Intl.DateTimeFormat('en',{timeZone:v});return true}catch{return false}
};
function windowValid(v){
 return keys(v,['earliest','latest'])&&timestamp(v.earliest)&&timestamp(v.latest)&&Date.parse(v.earliest)<=Date.parse(v.latest);
}
const optional=(value,validate)=>value===undefined||validate(value);
function budgetValid(b){
 return keys(b,['amount','currency'])&&typeof b.amount==='number'&&Number.isFinite(b.amount)&&b.amount>=0&&/^[A-Z]{3}$/.test(b.currency??'');
}
const scenarioRules={
 preferences:label,arrival:windowValid,departure:windowValid,returnCity:label,
 returnArrivalDate:validDate,returnArrivalZone:validZone,totalBudget:budgetValid,
 dateLineCrossing:v=>typeof v==='boolean'
};
function scenarioValid(s){
 return keys(s,Object.keys(scenarioRules))&&Object.entries(scenarioRules).every(([k,validate])=>optional(s[k],validate));
}
// Shared server-only builder. The trusted session supplies runId and model.
export function buildGeneralCalibrationPreview(input,{model,runId,createdAt=Date.now()}){
 if(!label(model))throw fail('GENERAL_CALIBRATION_MODEL_REQUIRED');
 if(input===null||typeof input!=='object'||Array.isArray(input))throw fail('GENERAL_CALIBRATION_INPUT_INVALID');
 input=canonicalInput(input);
 const {travelerScenario,...form}=input;
 if(Object.hasOwn(form,'consent')||(travelerScenario!==undefined&&!scenarioValid(travelerScenario)))throw fail('GENERAL_CALIBRATION_INPUT_INVALID');
 // The description is already validated as scenario data. Keep it verbatim
 // rather than truncating it to a place label or inventing a destination.
 const hasDescription=label(travelerScenario?.preferences);
 const {modelInput,tripDays,ownedAppointments}=referenceWholeInput(form,{rehearsal:true,general:true,hasDescription});
 if(!travelDatesValid(modelInput,travelerScenario)||!travelAppointmentsValid(ownedAppointments,travelerScenario))throw fail('GENERAL_CALIBRATION_INPUT_INVALID');
 const flexibleDates=modelInput.startDate===null||modelInput.endDate===null;
 const {task,strategy,version,fingerprint,...definition}=referenceGeneralTaskDefinition({flexibleDates});
 // Use the trusted persisted session time; never the time of recovery or
 // a date/time zone inferred from the traveler's destination.
 const reference=flexibleDates?{requestReferenceDate:new Date(createdAt).toISOString().slice(0,10)}:{};
 const requestBody=referencePlanRequestBody({...modelInput,...reference,ownedAppointments,...(travelerScenario===undefined?{}:{travelerScenario})},{...definition,tripDays},model);
 return freeze({mode:'rehearsal',runId,requestId:form.requestId,input:structuredClone(input),
  status:'preview',contractGaps:[],inputFingerprint:inputFingerprint(input),
  taskIdentity:{task,strategy,version,fingerprint},requestBody,requestFingerprint:jsonHash(requestBody),
  networkExecuted:false,dispatchApproved:false});
}
// No provider, environment credential, HTTP registration, or dispatch entry.
// Finalize is rehearsal-only; a later live operator must use independent durable
// authority and a new review of the exact immutable input and request bytes.
export function createGeneralCalibrationPreviewStore({model,clock=Date.now}){
 if(!label(model))throw fail('GENERAL_CALIBRATION_MODEL_REQUIRED');
 const sessions=new Map();
 function createSession(ownerId){
  if(!label(ownerId))throw fail('GENERAL_CALIBRATION_OWNER_REQUIRED');
  const requestId=randomUUID(),runId=randomUUID();
  sessions.set(requestId,{ownerId,runId,createdAt:clock(),final:null});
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
   if(session.final.inputFingerprint!==inputFingerprint(input))throw fail('GENERAL_CALIBRATION_INPUT_LOCKED');
   return session.final;
  }
  return buildGeneralCalibrationPreview(input,{model,runId:session.runId,createdAt:session.createdAt});
 }
 function finalize(ownerId,input){
  const session=sessionFor(ownerId,input);
  const snapshot=preview(ownerId,input);
  if(snapshot.status==='preview')session.final=snapshot;
  return snapshot;
 }
 return {createSession,preview,finalize};
}
