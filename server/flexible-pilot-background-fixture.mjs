// #598 offline background-transport proof. No live URL, API credential,
// provider meter, production registration or change to the approved runner.
// An injected synthetic transport receives only the fixed public-case body.
// Its SQLite journal models the provider receipt, not a new trip store.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {flexiblePilotRequestPlan} from './flexible-pilot-admission.mjs';
import {approvedFlexibleFixtureContext} from './flexible-plan-journey-fixture.mjs';
import {flexiblePilotReport} from './flexible-plan-pilot-report.mjs';
import {projectFlexibleModelFixture} from './flexible-plan-task-result.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const responseId=x=>typeof x==='string'&&/^resp_[A-Za-z0-9_-]{1,256}$/.test(x);
const pending=new Set(['queued','in_progress']);
const terminal=new Set(['completed','failed','cancelled','incomplete','unavailable']);
const env=Object.freeze({RIHLA_PLAN_MODEL:'synthetic-background-pilot'});
function proofPlan(){
 const original=flexiblePilotRequestPlan(env);
 const body={...original.body,background:true};
 if(body.store!==false){throw fail('BACKGROUND_PROOF_STORE_INVALID')}
 return {...original,body,requestFingerprint:digest(body),foregroundFingerprint:original.requestFingerprint};
}
function bindingFor(plan,ownerId,request,draftId,readAuthorizedContext){
 if(!uuid(request?.requestId)||!uuid(draftId)||request.intent!=='plan'||request.tripId!==null||
  request.baseRevision!==null||request.draftId!==null){throw fail('BACKGROUND_PROOF_REQUEST_INVALID')}
 const input=approvedFlexibleFixtureContext(request,readAuthorizedContext);
 if(!isDeepStrictEqual(input,JSON.parse(plan.body.input))){throw fail('PILOT_PUBLIC_CONTEXT_MISMATCH')}
 return {ownerId,requestId:request.requestId,draftId,requestFingerprint:plan.requestFingerprint,
  contextFingerprint:digest([request,input])};
}
function view(row){
 if(!row)return null;
 const status=row.status==='awaiting_id'?'unknown_outcome':row.status;
 return {requestId:row.binding.requestId,status,outcome:row.outcome??null};
}
function checkEnvelope(raw,id){
 if(!responseId(raw?.id)||(id!==null&&raw.id!==id)||
  ![...pending,'completed','failed','cancelled','incomplete'].includes(raw.status)){
  throw fail('BACKGROUND_PROOF_RESPONSE_INVALID');
 }
}
function projectCompleted(plan,raw,request,draftId){
 const response={identity:plan.identity,raw};
 const report=flexiblePilotReport(response,{env});
 if(report.reportedModel!==plan.body.model||!['plan','needs_input'].includes(report.result)){
  return {status:'unavailable',outcome:null};
 }
 return {status:'completed',outcome:projectFlexibleModelFixture({response,request,draftId,
  revision:1,observations:[],taskVersion:2})};
}
function seal(caseId,body){return digest([caseId,body])}

export function flexiblePilotBackgroundFixture(db,{ownerId,transport,readAuthorizedContext,testOnly=false}={}){
 if(testOnly!==true||typeof ownerId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)||
  typeof transport!=='function'||transport===globalThis.fetch||typeof readAuthorizedContext!=='function'){
  throw fail('BACKGROUND_PROOF_FIXTURE_REQUIRED');
 }
 const plan=proofPlan(),caseId=plan.caseId;
 db.exec(`CREATE TABLE IF NOT EXISTS background_public_pilot_proof(
  case_id TEXT PRIMARY KEY NOT NULL, body TEXT NOT NULL, seal TEXT NOT NULL)`);
 const find=db.prepare('SELECT body,seal FROM background_public_pilot_proof WHERE case_id=?');
 const insert=db.prepare('INSERT OR IGNORE INTO background_public_pilot_proof(case_id,body,seal) VALUES(?,?,?)');
 const update=db.prepare('UPDATE background_public_pilot_proof SET body=?,seal=? WHERE case_id=? AND seal=?');
 function readStored(){
  const stored=find.get(caseId);
  if(!stored)return null;
  if(stored.seal!==seal(caseId,stored.body)){throw fail('BACKGROUND_PROOF_JOURNAL_INVALID')}
  return {row:JSON.parse(stored.body),seal:stored.seal};
 }
 function read(binding){
  const stored=readStored();
  if(stored&&!isDeepStrictEqual(stored.row.binding,binding)){throw fail('BACKGROUND_PROOF_CASE_CONFLICT')}
  return stored;
 }
 function save(binding,previous,next){
  const body=JSON.stringify(next),nextSeal=seal(caseId,body);
  if(update.run(body,nextSeal,caseId,previous.seal).changes===1){return next}
  // A concurrently completed poll must not be overwritten by an older status.
  const current=read(binding);
  if(!current){throw fail('BACKGROUND_PROOF_JOURNAL_INVALID')}
  return current.row;
 }
 function capture(request,draftId){
  const snapshot=structuredClone(request);
  return {snapshot,binding:bindingFor(plan,ownerId,snapshot,draftId,readAuthorizedContext)};
 }
 function recheck(snapshot,draftId,binding){
  if(!isDeepStrictEqual(bindingFor(plan,ownerId,snapshot,draftId,readAuthorizedContext),binding)){
   throw fail('BACKGROUND_PROOF_CASE_CONFLICT');
  }
 }
 function advance(snapshot,draftId,binding,previous,raw){
  checkEnvelope(raw,previous.row.providerId);
  // First establish the provider identifier durably, before validating or
  // projecting output. A crash later can only poll that same identifier.
  let known=previous;
  if(previous.row.providerId===null){
   const row=save(binding,previous,{...previous.row,providerId:raw.id,status:'queued'});
   known=read(binding);
   if(row.providerId!==raw.id||!known){throw fail('BACKGROUND_PROOF_RESPONSE_INVALID')}
  }
  if(terminal.has(known.row.status)){return view(known.row)}
  recheck(snapshot,draftId,binding);
  const result=raw.status==='completed'?projectCompleted(plan,raw,snapshot,draftId):{status:raw.status,outcome:null};
  return view(save(binding,known,{...known.row,...result}));
 }
 async function start(request,draftId){
  const {snapshot,binding}=capture(request,draftId),initial={binding,status:'awaiting_id',providerId:null,outcome:null};
  const body=JSON.stringify(initial);
  // Exclusive, durable claim before the sole simulated POST. No send on an
  // ambiguous claim, even if it may have failed before reaching the provider.
  if(insert.run(caseId,body,seal(caseId,body)).changes!==1){return view(read(binding).row)}
  const previous=read(binding);
  let raw;
  try{raw=await transport({method:'POST',path:'/v1/responses',body:structuredClone(plan.body)})}
  catch{return view(previous.row)}
  return advance(snapshot,draftId,binding,previous,raw);
 }
 function recover(request,draftId){
  const {binding}=capture(request,draftId);
  return view(read(binding)?.row);
 }
 async function poll(request,draftId){
  const {snapshot,binding}=capture(request,draftId),previous=read(binding);
  if(!previous||previous.row.providerId===null||terminal.has(previous.row.status)){return view(previous?.row)}
  let raw;
  try{raw=await transport({method:'GET',path:'/v1/responses/'+previous.row.providerId})}
  catch{
   // A transient read failure is not completion, cancellation or permission
   // to POST again. Preserve the journal; the same identifier may be polled.
   return {...view(previous.row),status:'unknown_outcome'};
  }
  return advance(snapshot,draftId,binding,previous,raw);
 }
 function existingDraft(request){
  const stored=readStored();
  if(!stored){return null}
  const binding=stored.row.binding;
  if(binding.ownerId!==ownerId||binding.requestId!==request?.requestId){throw fail('BACKGROUND_PROOF_CASE_CONFLICT')}
  return binding.draftId;
 }
 function recoverExisting(request){
  const draftId=existingDraft(request);
  return draftId===null?null:recover(request,draftId);
 }
 async function pollExisting(request){
  const draftId=existingDraft(request);
  return draftId===null?null:poll(request,draftId);
 }
 return Object.freeze({start,recover,poll,recoverExisting,pollExisting,requestFingerprint:plan.requestFingerprint,foregroundFingerprint:plan.foregroundFingerprint});
}
