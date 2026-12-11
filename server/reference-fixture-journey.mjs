// End-to-end operator fixture using the existing durable attempt ledger.
// Never expose this constructor in HTTP or use real traveler data. The
// injected transport and appointment reader are trusted test dependencies.
import {randomUUID} from 'node:crypto';
import {generationJobAccess} from './generation-job-store.mjs';
import {referenceFixtureApprovalAccess} from './reference-fixture-approval.mjs';
import {referencePlanTaskDefinition} from './reference-plan-task-definition.mjs';
import {runReferencePlanFixture} from './reference-plan-task-transport.mjs';
import {completeReferenceFixtureFromResponse} from './reference-fixture-integration.mjs';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';
import {referenceFormContext} from './reference-form-context.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
 Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const label=value=>typeof value==='string'&&value.trim().length>0;
const allowed=new Set(['requestId','request','consent','destination','startDate','endDate','mode']);

function fixtureInput(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!allowed.has(key))||
  !label(input.request)||input.consent!==true){throw fail('REFERENCE_FIXTURE_INPUT_INVALID')}
 const {requestId,request,destination,startDate,endDate,mode}=input;
 if(destination!==undefined&&!label(destination)||startDate!==undefined&&!date(startDate)||
  endDate!==undefined&&!date(endDate)||mode!==undefined&&!['walk','car','transit','taxi','rail','mixed'].includes(mode)){
  throw fail('REFERENCE_FIXTURE_INPUT_INVALID');
 }
 const tripDays=startDate&&endDate?(Date.parse(endDate)-Date.parse(startDate))/86400000+1:undefined;
 if(tripDays!==undefined&&(tripDays<1||tripDays>GENERATION_LIMITS.days)){throw fail('REFERENCE_FIXTURE_INPUT_INVALID')}
 return {requestId,tripDays,modelInput:{request,destination,startDate,endDate,mode}};
}
function matchesFormAppointments(expected,actual){
 if(expected.length!==actual.length){return false}
 const byId=new Map(actual.map(row=>[row?.id,row]));
 return expected.every(row=>{
  const trusted=byId.get(row.id);
  return trusted!=null&&Object.keys(row).every(key=>row[key]===trusted[key]);
 });
}
function draftView(stored){
 const {job,snapshot}=stored;
 return {status:'draft_ready',requestId:job.requestId,draftTripId:job.draftTripId,draftRevision:job.draftRevision,
  expiresAt:new Date(job.expiresAt).toISOString(),referencePlan:snapshot.referencePlan};
}
export function referenceFixtureJourneyAccess(db,{ownerId,clock=Date.now,env,fetcher,readOwnedAppointments,referenceFixtures=false}={}){
 if(referenceFixtures!==true||typeof fetcher!=='function'||fetcher===globalThis.fetch||
  typeof readOwnedAppointments!=='function'){throw fail('REFERENCE_FIXTURE_ACCESS_REQUIRED')}
 const store=generationJobAccess(db,ownerId,{clock,referenceFixtures:true});
 const approvalStore=referenceFixtureApprovalAccess(db,{ownerId,clock,referenceFixtures:true});
 function appointments(requestId){
  const rows=readOwnedAppointments(requestId);
  if(!Array.isArray(rows)){throw fail('REFERENCE_PROTECTED_CONTEXT_REQUIRED')}
  return structuredClone(rows);
 }
 function recover(requestId){
  const job=store.readGenerationJob(requestId);
  if(!job)return null;
  if(job.status==='saved'){
   const record=job.savedTripId?approvalStore.get(job.savedTripId):null;
   return record?{status:'saved',requestId,savedTripId:record.trip.id,revision:record.trip.revision}:{status:'unavailable',requestId};
  }
  if(job.status==='draft_ready'){
   const stored=store.readReferenceGenerationFixture(requestId);
   return stored?draftView(stored):{status:'unavailable',requestId};
  }
  if(job.status==='blocked'){
   const question=store.readReferenceQuestionFixture(requestId);
   if(question){return question}
  }
  // A lost answer or provider failure never authorizes automatic dispatch.
  return {status:'unknown_outcome',requestId};
 }
 async function startNormalized({requestId,tripDays,modelInput},ownedAppointments){
  const {fingerprint}=referencePlanTaskDefinition();
  const claimed=store.claimGenerationJob(requestId,JSON.stringify({modelInput,ownedAppointments,fingerprint}));
  if(!claimed.created){return recover(requestId)}
  const response=await runReferencePlanFixture({...modelInput,ownedAppointments},{env,fetcher,tripDays});
  const expiresAt=claimed.job.createdAt+GENERATION_LIMITS.ttlMinutes*60000;
  const completed=completeReferenceFixtureFromResponse({store,requestId,tripId:randomUUID(),revision:1,
   expiresAt,response,expectedDates:modelInput,ownedAppointments:appointments(requestId)});
  if(completed.status==='needs_input'){
   store.completeReferenceQuestionFixture(requestId,{question:{question:completed.question,reason:completed.reason},expiresAt});
   return recover(requestId);
  }
  if(completed.status==='partial_plan'){
   store.completeReferencePartialFixture(requestId,{partial:{plan:completed.plan,startDate:modelInput.startDate,endDate:modelInput.endDate},expiresAt});
   return recover(requestId);
  }
  if(completed.status==='fixture_review_needed'){
   store.completeReferenceReviewFixture(requestId,{review:{plan:completed.plan,diagnostics:completed.diagnostics},expiresAt});
   return recover(requestId);
  }
  return completed.status==='fixture_draft_stored'?recover(requestId):completed;
 }
 async function start(input){
  const context=fixtureInput(input);
  return startNormalized(context,appointments(context.requestId));
 }
 // Explicit operator fixture only. The trusted reader must independently
 // retain the fixed appointments for approval and recovery; the form cannot
 // replace an existing owner-scoped protected context.
 async function startForm(input){
  const context=referenceFormContext(input,{now:clock()});
  const ownedAppointments=appointments(context.requestId);
  if(!matchesFormAppointments(context.ownedAppointments,ownedAppointments)){
   throw fail('REFERENCE_PROTECTED_CONTEXT_REQUIRED');
  }
  return startNormalized(context,context.ownedAppointments);
 }
 function approve(requestId,tripId,approval){
  const stored=store.readReferenceGenerationFixture(requestId);
  if(!stored||stored.snapshot.trip.id!==tripId||stored.snapshot.trip.revision!==approval?.baseRevision){
   throw fail('REFERENCE_APPROVAL_STALE');
  }
  // The UI submits a revision, never a raw body, digest, provider assertion or
  // protected context. The existing atomic transaction checks this digest.
  return approvalStore.approve(requestId,{approval,expectedFingerprint:stored.snapshotFingerprint,ownedAppointments:appointments(requestId)});
 }
 return Object.freeze({start,startForm,recover,approve,get:tripId=>approvalStore.get(tripId)?.trip??null});
}
