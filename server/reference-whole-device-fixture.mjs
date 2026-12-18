// Explicit local synthetic #603 host. No production routes, real trip input,
// external fetch, credentials supplied by callers, or permanent database.
// Use listen(port) to bind only to 127.0.0.1; use a same-origin web test proxy.
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {openSessions} from './account-sessions.mjs';
import {createSessionScope} from './session-scope.mjs';
import {openOwnedStore} from './owned-store.mjs';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {runProjectedWholeReferenceFixture} from './reference-whole-journey-projection.mjs';
import {wholeReferenceLedgerAccess} from './reference-whole-journey-ledger.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const fail=code=>Object.assign(new Error(code),{code});
const invalid=()=>fail('REFERENCE_FIXTURE_INPUT_INVALID');
const stale=()=>fail('REFERENCE_APPROVAL_STALE');
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const jobPath=new RegExp('^/itineraries/jobs/('+uuid+')$');
const draftPath=new RegExp('^/itineraries/('+uuid+')$');
const savePath=new RegExp('^/itineraries/('+uuid+')/approve$');
const modelPath=new RegExp('^/trips/('+uuid+')/model$');
const tokenPrefix='rihla-fixture-';
const health=Object.freeze({status:'ok',mode:'synthetic-whole-reference-fixture',fixture:true,
 openaiConfigured:false,mapsConfigured:false,providerResponses:'synthetic',database:'temporary_sqlite',
 bookingChanges:false,generationStrategy:'reference_model',referenceWholeJourneyVersion:2});
const missing=()=>({status:404,data:{error:'NOT_FOUND'}});
const result=(data,status=200)=>({status,data});

function syntheticContext(raw){
 const normalized=referenceWholeInput(raw);
 const {modelInput:actual,ownedAppointments}=normalized;
 if(actual.travelers.adults!==2||![0,1].includes(actual.travelers.children))throw invalid();
 if(actual.originCountry!==null&&actual.originCountry!==sample.input.originCountry)throw invalid();
 const expected=referenceWholeInput({...sample.input,originCountry:raw.originCountry,travelers:actual.travelers,
  activityPreferences:actual.activityPreferences===null?undefined:{interests:[]}});
 if(!isDeepStrictEqual(actual,expected.modelInput)||ownedAppointments.length!==0)throw invalid();
 return {input:structuredClone(raw),ownedAppointments,normalized};
}
function omit(value,keys){return Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)))}
function rawFact(value){
 if(Array.isArray(value))return value.map(item=>rawFact(item));
 if(value===null||typeof value!=='object')return value;
 if(Object.hasOwn(value,'verification'))return {basis:value.basis,citations:[]};
 return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='fetchedAt').map(([key,item])=>[key,rawFact(item)]));
}
function syntheticPlan(){
 const source=structuredClone(sample.draft.journey),proposal=['origin','bookingStatus','protectedBookingId'];
 const journey=omit(source,['version','startDate','endDate','travelers','referencePlan','bookingExecuted']);
 journey.travelSegments=journey.travelSegments.map(segment=>omit(segment,proposal));
 journey.lodging=journey.lodging.map(group=>({...omit(group,['selection']),
  options:group.options.map(option=>omit(option,[...proposal,'sourceIds']))}));
 const days=source.referencePlan.days.map(day=>({...day,visits:day.visits.map(visit=>omit(visit,['readiness'])),
  legs:day.legs.map(leg=>omit(leg,['cost','costEvidence','alternatives']))}));
 return rawFact({schemaVersion:3,result:'plan',days,question:null,journey});
}
async function fixtureResponse(url,options){
 if(url!=='https://api.openai.com/v1/responses'||options?.method!=='POST')throw invalid();
 // Even though the full model-task transport runs, this never calls fetch.
 return {ok:true,json:async()=>({status:'completed',output:[{type:'message',
  content:[{type:'output_text',text:JSON.stringify(syntheticPlan())}]}]})};
}
function localDate(zone,at){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})
  .formatToParts(new Date(at)).map(part=>[part.type,part.value]));
 return parts.year+'-'+parts.month+'-'+parts.day;
}
function summary({id,revision,journey},at){
 const {origin,stops,referencePlan,travelers,startDate,endDate}=journey,days=referencePlan.days;
 const cities=[...new Set(stops.map(stop=>stop.city))],countries=[...new Set(stops.map(stop=>stop.country))];
 const date=localDate(origin.zone,at);
 let phase='during';
 if(date<startDate)phase='before';
 else if(date>endDate)phase='after';
 const unknown=()=>({done:null,total:null});
 return {kind:'private_reference_trip',id,revision,destination:cities.join(' — '),
  destinationCity:cities.length===1?cities[0]:null,destinationCountry:countries.length===1?countries[0]:null,
  phase,startDate,endDate,zone:days.every(day=>day.zone===days[0].zone)?days[0].zone:null,
  travelers:travelers.adults+travelers.children,travelerParty:travelers,
  stages:{plan:{done:days.filter(day=>day.visits.length>0).length,total:days.length},
   book:unknown(),link:unknown(),manage:unknown()},actionCount:0,image:null};
}
function tokenFrom(req){
 const auth=req.headers.authorization;
 if(typeof auth!=='string'||req.headersDistinct.authorization?.length!==1||
  !/^Bearer rihla-fixture-[0-9a-f]{64}$/.test(auth))return null;
 return auth.slice(7+tokenPrefix.length);
}
async function readBody(req){
 const chunks=[];let size=0;
 for await(const chunk of req){
  size+=chunk.length;
  if(size>262144)throw invalid();
  chunks.push(chunk);
 }
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw invalid()}
}
function reply(res,status,data){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(data));
}
function errorResult(error){
 if(error?.code==='SESSION_NOT_LIVE')return result({error:'SESSION_NOT_LIVE'},401);
 if(['REFERENCE_FIXTURE_INPUT_INVALID','REFERENCE_WHOLE_INPUT_INVALID','REFERENCE_PLANNING_APPROVAL_REQUIRED'].includes(error?.code)){
  return result({error:error.code},400);
 }
 if(['GENERATION_REQUEST_ID_REUSED','REFERENCE_APPROVAL_STALE'].includes(error?.code))return result({error:error.code},409);
 return result({error:'REFERENCE_FIXTURE_UNAVAILABLE'},503);
}
function storedStatus(id,recovered){
 if(recovered?.status==='itinerary_draft'){
  return {requestId:id,status:'draft_ready',draftTripId:recovered.trip.id,draftRevision:recovered.trip.revision,expiresAt:recovered.expiresAt};
 }
 if(recovered?.status==='saved')return {requestId:id,status:'saved',savedTripId:recovered.tripId};
 if(recovered?.status==='unknown_outcome')return {requestId:id,status:'unknown_outcome'};
 return null;
}
function ownerJourney({db,ownerId,scope,clock,fetcher,tasks}){
 const contexts=new Map(),published=new Map(),running=new Set();
 const ledger=scope.guardStore(wholeReferenceLedgerAccess(db,{ownerId,clock,referenceFixtures:true,readContext:id=>contexts.get(id)}));
 function status(id){
  if(running.has(id))return {requestId:id,status:'running',stage:'planning'};
  const value=ledger.recover(id);
  if(value===null&&contexts.has(id))return {requestId:id,status:'unavailable'};
  return storedStatus(id,value);
 }
 async function execute(id,input){
  const projected=await runProjectedWholeReferenceFixture(input,{fetcher,readOwnedAppointments:requestId=>{
   scope.assertLive();
   return contexts.get(requestId)?.ownedAppointments;
  }});
  scope.assertLive();
  if(projected.status==='conditional_draft')ledger.complete(id,{tripId:randomUUID(),projected});
 }
 function schedule(id,input){
  running.add(id);
  const task=execute(id,input).catch(()=>undefined).finally(()=>{running.delete(id);tasks.delete(task)});
  tasks.add(task);
 }
 function start(raw){
  const context=syntheticContext(raw),id=context.normalized.requestId,previous=contexts.get(id);
  if(previous&&!isDeepStrictEqual(previous.normalized,context.normalized))throw fail('GENERATION_REQUEST_ID_REUSED');
  if(!previous)contexts.set(id,context);
  let claim;
  try{claim=ledger.claim(id)}catch(error){if(!previous){contexts.delete(id)}throw error}
  if(claim.created)schedule(id,context.input);
  return result(status(id),claim.created?202:200);
 }
 function readDraft(id){
  const recovered=ledger.recover(id);
  if(recovered?.status!=='itinerary_draft')return missing();
  const {snapshotFingerprint,...view}=recovered;
  published.set(id,{tripId:view.trip.id,expectedFingerprint:snapshotFingerprint});
  return result(view);
 }
 function save(id,approval){
  const reviewed=published.get(id);
  if(!reviewed){
   if(ledger.recover(id)===null)return missing();
   throw stale();
  }
  return result(ledger.approve(id,{...reviewed,approval}),201);
 }
 function getModel(id){
  const saved=ledger.get(id);
  return saved?result(saved):missing();
 }
 return {start,status,readDraft,save,getModel,summaries:()=>ledger.list().map(trip=>summary(trip,clock()))};
}
const routes=[
 ['GET',/^\/trips$/,()=>result([])],
 ['GET',/^\/itineraries\/request-id$/,()=>result({requestId:randomUUID()})],
 ['POST',/^\/itineraries\/jobs$/,async(req,_id,ctx)=>{const body=await readBody(req);ctx.scope.assertLive();return ctx.journey.start(body)}],
 ['GET',jobPath,(_req,id,{journey})=>{const view=journey.status(id);return view?result(view):missing()}],
 ['GET',draftPath,(_req,id,{journey})=>journey.readDraft(id)],
 ['POST',savePath,async(req,id,ctx)=>{const body=await readBody(req);ctx.scope.assertLive();return ctx.journey.save(id,body)}],
 ['GET',/^\/me\/trips$/,(_req,_id,{journey})=>result({trips:journey.summaries()})],
 ['GET',modelPath,(_req,id,{journey})=>journey.getModel(id)]
];
async function dispatch(req,path,ctx){
 try{
  for(const [method,pattern,handle] of routes){
   const match=pattern.exec(path);
   if(req.method===method&&match)return await handle(req,match[1],ctx);
  }
  return missing();
 }catch(error){return errorResult(error)}
}
function safePath(raw){
 if(typeof raw!=='string'||!raw.startsWith('/')||raw.startsWith('//')||raw.includes('?'))return null;
 return new URL(raw,'http://localhost').pathname===raw?raw:null;
}
function accountSetup(path,sessions,db,clock,fetcher,tasks){
 const ownerId=randomUUID();
 sessions.provision(ownerId);
 // Reuse the existing schema bootstrap, not an alternate ledger.
 openOwnedStore(path,{ownerId,clock}).close();
 const scope=createSessionScope({resolve:sessions.resolve,ownerId});
 const journey=ownerJourney({db,ownerId,scope,clock,fetcher,tasks});
 const credential=sessions.issue(ownerId);
 return {ownerId,scope,journey,credential:{id:ownerId,token:tokenPrefix+credential.token,expiresAt:credential.expiresAt}};
}

export function createWholeReferenceFixtureServer({clock=Date.now,sessionClock=Date.now}={}){
 const root=mkdtempSync(join(tmpdir(),'rihla-whole-http-')),path=join(root,'fixture.sqlite');
 const tasks=new Set(),accounts=new Map(),credentials=[];
 let db,sessions,server,closed=false,closePromise,calls=0;
 const fetcher=(url,options)=>{calls++;return fixtureResponse(url,options)};
 async function close(){
  if(closePromise)return closePromise;
  closed=true;
  closePromise=(async()=>{
   if(server?.listening)await new Promise(resolve=>server.close(resolve));
   await Promise.allSettled([...tasks]);
   db?.close();sessions?.close();rmSync(root,{recursive:true,force:true});
  })();
  return closePromise;
 }
 try{
  sessions=openSessions(path,{clock:sessionClock});
  db=new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
  for(let i=0;i<2;i++){
   const account=accountSetup(path,sessions,db,clock,fetcher,tasks);
   accounts.set(account.ownerId,account);credentials.push(account.credential);
  }
  server=createServer(async(req,res)=>{
   try{
    if(closed)return reply(res,503,{error:'FIXTURE_CLOSED'});
    if(req.socket.remoteAddress!=='127.0.0.1')return reply(res,403,{error:'LOOPBACK_REQUIRED'});
    const route=safePath(req.url);
    if(route===null)return reply(res,404,{error:'NOT_FOUND'});
    if(req.method==='GET'&&route==='/health')return reply(res,200,health);
    const token=tokenFrom(req),account=token===null?null:accounts.get(sessions.resolve(token)?.id);
    if(!account)return reply(res,401,{error:'UNAUTHORIZED'});
    if(req.method==='POST'&&route==='/session/logout'){
     sessions.revoke(token);return reply(res,200,{status:'revoked'});
    }
    const out=await account.scope.run(token,()=>dispatch(req,route,account));
    if(closed||!sessions.resolve(token))return reply(res,401,{error:'SESSION_NOT_LIVE'});
    return reply(res,out.status,out.data);
   }catch{return reply(res,503,{error:'REFERENCE_FIXTURE_UNAVAILABLE'})}
  });
  server.requestTimeout=120000;server.headersTimeout=15000;
  return Object.freeze({accounts:credentials,generationCalls:()=>calls,close,
   listen(port=0){
    if(closed||server.listening||!Number.isSafeInteger(port)||port<0||port>65535)throw invalid();
    return new Promise((resolve,reject)=>{
     server.once('error',reject);
     server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve('http://127.0.0.1:'+server.address().port)});
    });
   },
   // Only the trusted test harness can inspect storage; no HTTP path exposes it.
   inspectOwner(id){
    if(!accounts.has(id))throw invalid();
    const reader=new DatabaseSync(path,{readOnly:true});
    try{return {attempts:reader.prepare('SELECT COUNT(*) AS n FROM owned_attempts WHERE owner_id=?').get(id).n,
     drafts:reader.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts WHERE owner_id=?').get(id).n,
     trips:reader.prepare('SELECT COUNT(*) AS n FROM owned_trips WHERE owner_id=?').get(id).n}}
    finally{reader.close()}
   }
  });
 }catch(error){
  db?.close();sessions?.close();rmSync(root,{recursive:true,force:true});throw error;
 }
}
