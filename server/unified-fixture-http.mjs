// #615 proposed transport proof. Only the explicit synthetic device host; no production registration.
// Trusted synthetic session, context and fake transport are injected by the host.
import {flexibleFixtureAttemptAccess,flexiblePilotReviewAttemptAccess,flexiblePilotProviderAttemptAccess} from './flexible-plan-attempt-fixture.mjs';
import {matchesUnifiedFixtureShape,readUnifiedSavedFixture} from './unified-saved-fixture-reader.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const tripPath=new RegExp('^/unified-trip-fixture/trips/('+uuid+')$');
const inputCodes=new Set(['INVALID_REQUEST','FLEXIBLE_REQUEST_REVIEW_REQUIRED','UNIFIED_FIXTURE_SAVE_INVALID']);
const deniedCodes=new Set(['FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED','FLEXIBLE_FIXTURE_CONTEXT_MISMATCH']);
const conflictCodes=new Set(['PILOT_RECOVERY_BINDING_MISMATCH','PILOT_ATTEMPT_ALREADY_RESERVED','GENERATION_REQUEST_ID_REUSED','UNIFIED_FIXTURE_SAVE_STALE','GENERATION_LEDGER_CONFLICT']);
const reply=(data,status=200)=>({data,status});
const missing=()=>reply({error:'NOT_FOUND'},404);
function errorReply(error){
 if(error?.code==='SESSION_NOT_LIVE')return reply({error:'SESSION_NOT_LIVE'},401);
 if(inputCodes.has(error?.code))return reply({error:'INVALID_REQUEST'},400);
 if(deniedCodes.has(error?.code))return reply({error:'CONTEXT_NOT_AUTHORIZED'},403);
 if(conflictCodes.has(error?.code))return reply({error:'REQUEST_CONFLICT'},409);
 return reply({error:'FIXTURE_UNAVAILABLE'},503);
}
function send(res,scope,result){
 const {status,data}=scope.authorized()===true?result:reply({error:'SESSION_NOT_LIVE'},401);
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(data));
}
async function readInput(req,name){
 const chunks=[];let size=0;
 for await(const chunk of req){
  size+=chunk.length;
  if(size>262144){throw fail('INVALID_REQUEST')}
  chunks.push(chunk);
 }
 let value;
 try{value=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw fail('INVALID_REQUEST')}
 if(!matchesUnifiedFixtureShape(name,value)){throw fail('INVALID_REQUEST')}
 return value;
}
function checked(name,value){
 if(!matchesUnifiedFixtureShape(name,value)){throw fail('FIXTURE_UNAVAILABLE')}
 return reply(value);
}
function outcome(requestId,result){
 if(result===null)return missing();
 const value={requestId,status:result.status,tripId:result.tripId??null,outcome:result.outcome??null};
 if(value.outcome!==null&&value.outcome.requestId!==requestId){throw fail('FIXTURE_UNAVAILABLE')}
 return checked('UnifiedTripFixtureAttemptProposed',value);
}
function summary(trip){
 const item={id:trip.id,revision:trip.revision,kind:trip.kind,destination:trip.context.destination,timing:trip.timing};
 if(trip.kind==='flexible'&&trip.plan.suggestedDates){item.suggestedDates=trip.plan.suggestedDates}
 return item;
}
function memoryOnly(db){
 const list=db.prepare('PRAGMA database_list').all();
 if(list.length!==1||list[0].name!=='main'||list[0].file!==''){throw fail('FIXTURE_UNAVAILABLE')}
}
export function createUnifiedFixtureHttp({db,ownerId,scope,clock,fetcher,readAuthorizedContext,readObservations,taskVersion=1,referenceFixtures=false}={}){
 if(referenceFixtures!==true||typeof scope?.authorized!=='function'||typeof scope.assertLive!=='function'||
  typeof readAuthorizedContext!=='function'){throw fail('FIXTURE_ACCESS_REQUIRED')}
 memoryOnly(db);
 const access=flexibleFixtureAttemptAccess(db,{ownerId,clock,fetcher,readObservations,taskVersion,readAuthorizedContext:id=>{
  scope.assertLive();
  return readAuthorizedContext(id);
 }});
 return attemptHttp({db,ownerId,scope,access});
}
// Private review transport, with the same five envelopes and scope checks.
// Never registered by createServer or by the synthetic device entry point.
export function createUnifiedPilotReviewHttp({db,ownerId,scope,clock,readAuthorizedContext,env,rateCard,approval,fetcher,ledger}={}){
 if(typeof scope?.authorized!=='function'||typeof scope.assertLive!=='function'||typeof readAuthorizedContext!=='function'){
  throw fail('FIXTURE_ACCESS_REQUIRED');
 }
 memoryOnly(db);
 const access=flexiblePilotReviewAttemptAccess(db,{ownerId,clock,env,rateCard,approval,fetcher,ledger,
  readAuthorizedContext:id=>{scope.assertLive();return readAuthorizedContext(id)}});
 return attemptHttp({db,ownerId,scope,access});
}
export function createUnifiedPilotProviderHttp({db,ownerId,scope,clock,readAuthorizedContext,env,rateCard,approval}={}){
 if(typeof scope?.authorized!=='function'||typeof scope.assertLive!=='function'||typeof readAuthorizedContext!=='function'){
  throw fail('FIXTURE_ACCESS_REQUIRED');
 }
 memoryOnly(db);
 const access=flexiblePilotProviderAttemptAccess(db,{ownerId,clock,env,rateCard,approval,
  readAuthorizedContext:id=>{scope.assertLive();return readAuthorizedContext(id)}});
 return attemptHttp({db,ownerId,scope,access});
}
function attemptHttp({db,ownerId,scope,access}){
 const list=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? ORDER BY id');
 const read=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?');
 async function dispatch(req){
  scope.assertLive();
  memoryOnly(db);
  const path=req.url??'';
  if(req.method==='POST'&&['/unified-trip-fixture/requests','/unified-trip-fixture/recover'].includes(path)){
   const input=await readInput(req,'UnifiedTripRequestProposed');
   scope.assertLive();
   const result=path.endsWith('/recover')?access.recover(input):await access.start(input);
   return outcome(input.requestId,result);
  }
  if(req.method==='POST'&&path==='/unified-trip-fixture/save'){
   const input=await readInput(req,'UnifiedTripSaveProposed');
   scope.assertLive();
   return checked('UnifiedTripSavedProposed',access.saveFirst(input));
  }
  if(req.method==='GET'&&path==='/unified-trip-fixture/trips'){
   return checked('UnifiedTripFixtureListProposed',{trips:list.all(ownerId).map(row=>summary(readUnifiedSavedFixture(row).trip))});
  }
  const match=tripPath.exec(path);
  if(req.method==='GET'&&match){
   const record=readUnifiedSavedFixture(read.get(ownerId,match[1]));
   return record?checked('UnifiedTripSavedProposed',record.trip):missing();
  }
  return missing();
 }
 return async (req,res)=>{
  let result;
  try{result=await dispatch(req)}catch(error){result=errorReply(error)}
  send(res,scope,result);
 };
}
