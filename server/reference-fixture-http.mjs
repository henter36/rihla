// Proposed native journey HTTP shapes, for a separately authenticated fixture
// host only. No production registration, real provider or legacy fallback.
// The host supplies an owner-scoped journey, clock and protected context.
import {randomUUID} from 'node:crypto';
import {referenceDraftEnvelope,referenceSavedEnvelope,referenceModelEnvelope,referenceBlockedEnvelope} from './reference-journey-envelopes.mjs';

const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const jobPath=new RegExp('^/itineraries/jobs/('+uuid+')$');
const draftPath=new RegExp('^/itineraries/('+uuid+')$');
const approvePath=new RegExp('^/itineraries/('+uuid+')/approve$');
const modelPath=new RegExp('^/trips/('+uuid+')/model$');
const idPattern=new RegExp('^'+uuid+'$');
const blocked=new Set(['needs_input','partial_plan','review_needed']);
const conflict=new Set(['GENERATION_REQUEST_ID_REUSED','GENERATION_ATTEMPT_ALREADY_RECORDED','REFERENCE_APPROVAL_STALE','REFERENCE_PROTECTED_CONFLICT','REFERENCE_PARTIAL_SAVE_STALE','REFERENCE_PARTIAL_RECORD_INVALID','REFERENCE_PARTIAL_DRAFT_INVALID']);
const badInput=new Set(['REFERENCE_FIXTURE_INPUT_INVALID','REFERENCE_PLANNING_APPROVAL_REQUIRED']);
const fail=code=>Object.assign(new Error(code),{code});

function send(res,scope,status,data,unauthorized='SESSION_NOT_LIVE'){
 if(!scope.authorized()){status=401;data={error:unauthorized}}
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(data));
}
async function readInput(req){
 const chunks=[];let size=0;
 for await(const chunk of req){
  size+=chunk.length;
  if(size>262144){throw fail('REFERENCE_FIXTURE_INPUT_INVALID')}
  chunks.push(chunk);
 }
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
 catch{throw fail('REFERENCE_FIXTURE_INPUT_INVALID')}
}
function statusFor(id,result){
 if(!result)return null;
 if(blocked.has(result.status))return referenceBlockedEnvelope(id,result);
 if(result.status==='draft_ready')return {requestId:id,status:result.status,draftTripId:result.draftTripId,draftRevision:result.draftRevision,expiresAt:result.expiresAt};
 if(result.status==='saved')return {requestId:id,status:result.status,savedTripId:result.savedTripId};
 if(['unknown_outcome','unavailable'].includes(result.status))return {requestId:id,status:result.status};
 throw fail('REFERENCE_FIXTURE_OUTCOME_INVALID');
}
function reply(data,status=200){return {status,data}}
const missing=()=>reply({error:'NOT_FOUND'},404);
function readDraft(id,{journey,clock,readOwnedAppointments,partialDrafts}){
 const result=journey.recover(id);
 if(result?.status!=='draft_ready')return missing();
 if(partialDrafts){
  return reply({status:'itinerary_draft',requestId:id,expiresAt:result.expiresAt,
   trip:{id:result.draftTripId,revision:result.draftRevision},referencePlan:result.referencePlan,
   canApprove:false,bookingExecuted:false,canSaveDraft:true});
 }
 return reply(referenceDraftEnvelope(result,{now:clock(),ownedAppointments:readOwnedAppointments(id)}));
}
async function startJob(req,ctx){
 const raw=await readInput(req);
 if(!idPattern.test(raw?.requestId??'')){throw fail('REFERENCE_FIXTURE_INPUT_INVALID')}
 ctx.scope.assertLive();
 const result=await ctx.journey.start(raw);
 return reply(statusFor(raw.requestId,result));
}
async function approveDraft(req,id,ctx){
 const body=await readInput(req);
 ctx.scope.assertLive();
 if(ctx.partialDrafts){return reply(ctx.journey.saveDraft(id,body),201)}
 const result=ctx.journey.recover(id);
 if(result?.status!=='draft_ready')throw fail('REFERENCE_APPROVAL_STALE');
 return reply(referenceSavedEnvelope(ctx.journey.approve(id,result.draftTripId,body)),201);
}
const routes=[
 // Legacy connection probe only; native records remain in /me/trips.
 ['GET',/^\/trips$/,()=>reply([])],
 ['GET',/^\/itineraries\/request-id$/,()=>reply({requestId:randomUUID()})],
 ['POST',/^\/itineraries\/jobs$/,(req,_id,ctx)=>startJob(req,ctx)],
 ['GET',jobPath,(_req,id,{journey})=>{const status=statusFor(id,journey.recover(id));return status?reply(status):missing()}],
 ['GET',draftPath,(_req,id,ctx)=>readDraft(id,ctx)],
 ['POST',approvePath,(req,id,ctx)=>approveDraft(req,id,ctx)],
 ['GET',/^\/me\/trips$/,(_req,_id,{summaries})=>reply({trips:summaries()})],
 ['GET',modelPath,(_req,id,{journey,partialDrafts})=>{const trip=journey.get(id);if(!trip){return missing()}return reply(partialDrafts?trip:referenceModelEnvelope(trip))}]
];
function errorReply(e){
 if(conflict.has(e?.code))return reply({error:e.code},409);
 if(badInput.has(e?.code))return reply({error:e.code},400);
 return reply({error:'REFERENCE_FIXTURE_UNAVAILABLE'},503);
}

// The experimental routes exist only in the explicitly selected v3 fixture.
const removalPath=/^\/reference-partial-fixture\/removals\/(preview|decide|recover)$/;
const removalErrors=new Map([
 ['INVALID_REQUEST',400],['REFERENCE_FIXTURE_INPUT_INVALID',400],['NOT_FOUND',404],
 ['REVISION_CONFLICT',409],['CONTEXT_CHANGED',409],['DECISION_CONFLICT',409],['PREVIEW_CONSUMED',409],
 ['PREVIEW_EXPIRED',410],['PROTECTED_VISIT',422],['INVALID_REMOVAL',422]
]);
function removalFailure(error){
 const status=removalErrors.get(error?.code);
 if(!status){return reply({error:'FIXTURE_UNAVAILABLE'},503)}
 return reply({error:status===400?'INVALID_REQUEST':error.code},status);
}
async function handleRemoval(req,res,ctx,action){
 const {scope,journey}=ctx;
 try{
  scope.assertLive();
  if(req.headersDistinct?.['x-rihla-reference-plan-version']?.length!==1||
   req.headers['x-rihla-reference-plan-version']!=='3'){
   return send(res,scope,400,{error:'INVALID_REQUEST'},'UNAUTHORIZED');
  }
  const body=await readInput(req);
  scope.assertLive();
  return send(res,scope,200,journey.removals[action](body),'UNAUTHORIZED');
 }catch(error){
  const result=removalFailure(error);
  return send(res,scope,result.status,result.data,'UNAUTHORIZED');
 }
}

export function createReferenceFixtureHttp({scope,journey,clock,readOwnedAppointments,summaries,referenceFixtures=false,partialDrafts=false}={}){
 if(referenceFixtures!==true||typeof scope?.authorized!=='function'||typeof scope.assertLive!=='function'||
  typeof clock!=='function'||typeof readOwnedAppointments!=='function'||typeof summaries!=='function'){
  throw fail('REFERENCE_FIXTURE_ACCESS_REQUIRED');
 }
 if(typeof partialDrafts!=='boolean'||(partialDrafts&&typeof journey?.saveDraft!=='function')){throw fail('REFERENCE_FIXTURE_ACCESS_REQUIRED')}
 const ctx={scope,journey,clock,readOwnedAppointments,summaries,partialDrafts};
 return async (req,res)=>{
  const match=removalPath.exec(req.url?.split('?')[0]??'');
  if(partialDrafts&&journey?.removals&&req.method==='POST'&&match){
   return handleRemoval(req,res,ctx,match[1]);
  }
  try{
   scope.assertLive();
   const path=req.url?.split('?')[0]??'';
   // The dedicated synthetic host is opt-in; an old client cannot receive
   // a draft as though it were a legacy executable reference plan.
   if(partialDrafts&&req.headersDistinct?.['x-rihla-reference-plan-version']?.length!==1){
    return send(res,scope,409,{error:'REFERENCE_PARTIAL_CLIENT_REQUIRED'});
   }
   if(partialDrafts&&req.headers['x-rihla-reference-plan-version']!=='3'){
    return send(res,scope,409,{error:'REFERENCE_PARTIAL_CLIENT_REQUIRED'});
   }
   for(const [method,pattern,handle] of routes){
    const match=pattern.exec(path);
    if(req.method===method&&match){
     const result=await handle(req,match[1],ctx);
     return send(res,scope,result.status,result.data);
    }
   }
   return send(res,scope,404,{error:'NOT_FOUND'});
  }catch(e){
   const result=errorReply(e);
   return send(res,scope,result.status,result.data);
  }
 };
}
