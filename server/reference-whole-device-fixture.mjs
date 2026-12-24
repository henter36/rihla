// Explicit #603 loopback hosts: synthetic by default, separately constructed
// operator calibration for the approved public case only. No production routes,
// real traveler input or credentials supplied by callers. Optional persistent
// storage is isolated to the fixed public operator pilot.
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
import {expiredCalibrationRecovery,createWholePilotWebAccess,WHOLE_PILOT_WEB_OWNER} from './reference-whole-pilot-web-access.mjs';
import {wholeReferencePilotCase} from './reference-whole-pilot-report.mjs';
import {calibrationApproval} from './reference-whole-pilot-approval.mjs';
import {liveCalibration,REHEARSAL} from './reference-whole-pilot-selection.mjs';
import {wholePilotPreflight} from './reference-whole-pilot-runner.mjs';
import {wholeOperatorTripPath} from './reference-whole-operator-store.mjs';
import {readCal04Repair,readCal05Repair,readCal06Repair,readCal07Repair,readCal08Repair} from './reference-cal04-repair.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const fail=code=>Object.assign(new Error(code),{code});
const invalid=()=>fail('REFERENCE_FIXTURE_INPUT_INVALID');
const stale=()=>fail('REFERENCE_APPROVAL_STALE');
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const jobPath=new RegExp('^/itineraries/jobs/('+uuid+')$');
const draftPath=new RegExp('^/itineraries/('+uuid+')$');
const savePath=new RegExp('^/itineraries/('+uuid+')/approve$');
const modelPath=new RegExp('^/trips/('+uuid+')/model$');
const visitPreviewPath=new RegExp('^/trips/('+uuid+')/reference-visit-edit/preview$');
const visitApprovePath=new RegExp('^/trips/('+uuid+')/reference-visit-edit/approve$');
const tokenPrefix='rihla-fixture-';
const health=Object.freeze({status:'ok',mode:'synthetic-whole-reference-fixture',fixture:true,
 openaiConfigured:false,mapsConfigured:false,providerResponses:'synthetic',database:'temporary_sqlite',
 bookingChanges:false,generationStrategy:'reference_model',referenceWholeJourneyVersion:2,referenceVisitEditVersion:1});
const missing=()=>({status:404,data:{error:'NOT_FOUND'}});
const result=(data,status=200)=>({status,data});

// A second, exactly matched synthetic case provides room to edit a visit
// without moving a fixed appointment. No arbitrary traveler appointments.
const protectedDay=sample.draft.journey.referencePlan.days[1];
const syntheticFixed={date:protectedDay.date,title:'موعد محمي — اصطناعي',
 place:protectedDay.visits[0].place.name,start:900,duration:60};
function syntheticContext(raw){
 const normalized=referenceWholeInput(raw);
 const {modelInput:actual,ownedAppointments}=normalized;
 if(actual.travelers.adults!==2||![0,1].includes(actual.travelers.children))throw invalid();
 if(actual.originCountry!==null&&actual.originCountry!==sample.input.originCountry)throw invalid();
 const fixtureAppointment=ownedAppointments.length===1?{planning:{zone:protectedDay.zone},fixedAppointments:[syntheticFixed]}:{};
 const expected=referenceWholeInput({...sample.input,originCountry:raw.originCountry,travelers:actual.travelers,
  activityPreferences:actual.activityPreferences===null?undefined:{interests:[]},...fixtureAppointment});
 if(!isDeepStrictEqual(normalized,{...expected,requestId:normalized.requestId}))throw invalid();
 return {input:structuredClone(raw),ownedAppointments,normalized};
}
function operatorContext(raw,operatorInput){
 const operatorNormalized=referenceWholeInput(operatorInput);
 // The existing web form omits originCountry. In this one public case the
 // country is already part of the approved context; never override an explicitly
 // different country or infer it for a traveler.
 const input={...raw,originCountry:raw?.originCountry===undefined?operatorInput.originCountry:raw.originCountry};
 const normalized=referenceWholeInput(input);
 if(!isDeepStrictEqual(normalized,operatorNormalized))throw invalid();
 return {input,ownedAppointments:normalized.ownedAppointments,normalized};
}
function omit(value,keys){return Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)))}
function rawFact(value){
 if(Array.isArray(value))return value.map(item=>rawFact(item));
 if(value===null||typeof value!=='object')return value;
 if(Object.hasOwn(value,'verification'))return {basis:value.basis,citations:[]};
 return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='fetchedAt').map(([key,item])=>[key,rawFact(item)]));
}
function addSyntheticAppointment(source,appointment){
 if(!appointment)return;
 const day=source.referencePlan.days[1],visit=day.visits[0],last=day.legs[1];
 visit.durationMinutes=60;
 const fixed={...structuredClone(visit),id:'d2-fixed',title:appointment.title,kind:'protected',
  protectedActivityId:appointment.id,start:appointment.start,durationMinutes:appointment.durationMinutes};
 const middle={...structuredClone(last),id:'d2-middle',toId:fixed.id,durationMinutes:20,
  departAt:'2026-12-23T11:00:00+01:00',arriveAt:'2026-12-23T11:20:00+01:00'};
 last.fromId=fixed.id;
 day.visits.push(fixed);
 day.legs.splice(1,0,middle);
}
export function syntheticPlan(appointment){
 const source=structuredClone(sample.draft.journey),proposal=['origin','bookingStatus','protectedBookingId'];
 addSyntheticAppointment(source,appointment);
 const journey=omit(source,['version','startDate','endDate','travelers','referencePlan','bookingExecuted']);
 journey.travelSegments=journey.travelSegments.map(segment=>omit(segment,proposal));
 journey.lodging=journey.lodging.map(group=>({...omit(group,['selection']),
  options:group.options.map(option=>omit(option,[...proposal,'sourceIds']))}));
 const days=source.referencePlan.days.map(day=>({...day,visits:day.visits.map(visit=>omit(visit,['readiness'])),
  legs:day.legs.map(leg=>omit(leg,['cost','costEvidence','alternatives']))}));
 return rawFact({schemaVersion:3,result:'plan',days,question:null,journey});
}
async function fixtureResponse(url,options,appointment){
 if(url!=='https://api.openai.com/v1/responses'||options?.method!=='POST')throw invalid();
 // Even though the full model-task transport runs, this never calls fetch.
 return {ok:true,json:async()=>({status:'completed',output:[{type:'message',
  content:[{type:'output_text',text:JSON.stringify(syntheticPlan(appointment))}]}]})};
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
 if(error?.code==='REFERENCE_EDIT_NOT_FOUND')return missing();
 if(error?.code==='REFERENCE_EDIT_INVALID')return result({error:error.code},400);
 if(['REFERENCE_EDIT_PROTECTED','REFERENCE_EDIT_WINDOW_CONFLICT','REFERENCE_EDIT_TRANSPORT_REVIEW','REFERENCE_EDIT_LOCAL_TIME_REVIEW'].includes(error?.code)){
  return result({error:error.code},422);
 }
 if(['GENERATION_REQUEST_ID_REUSED','REFERENCE_APPROVAL_STALE','REFERENCE_EDIT_STALE','REFERENCE_EDIT_CONTEXT_REQUIRED'].includes(error?.code))return result({error:error.code},409);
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
function ownerJourney({db,ownerId,scope,clock,fetcher,tasks,operator}){
 const contexts=new Map(),published=new Map(),running=new Set(),outcomes=new Map();
 const recovery=operator?.recovery,repair=operator?.repair;
 const pilot=operator&&!recovery&&!repair?createWholePilotWebAccess({...operator.options,ownerId,authorize:id=>id===ownerId&&scope.authorized()}):null;
 const fixedContext=operator?operatorContext(operator.input,operator.input):null;
 const readContext=id=>contexts.get(id)??(id===fixedContext?.normalized.requestId?fixedContext:null);
 const durable=Boolean(operator?.tripPath);
 const ledger=scope.guardStore(wholeReferenceLedgerAccess(db,{ownerId,clock,referenceFixtures:true,readContext}));
 function restoreRecordedDraft(id,projection){
  // The fixed public context was already bound to the validated durable
  // report. A durable ledger preserves its original claim time and identity.
  contexts.set(id,operatorContext(operator.input,operator.input));
  let claim;
  try{claim=ledger.claim(id)}catch(error){contexts.delete(id);throw error}
  if(!claim.created&&!durable)throw fail('GENERATION_LEDGER_CONFLICT');
  if(!claim.created&&claim.job.status!=='started')return storedStatus(id,ledger.recover(id))??{requestId:id,status:'unavailable'};
  try{return storedStatus(id,ledger.complete(id,{tripId:randomUUID(),projected:projection}))}
  catch(error){
   if(!durable)throw error;
   // Another host may have completed the same claim, or its original TTL
   // may have elapsed. Never replace the claim or revive an expired draft.
   if(error.code==='REFERENCE_APPROVAL_STALE')return {requestId:id,status:'unavailable'};
   if(error.code==='GENERATION_LEDGER_CONFLICT'){
    const recovered=ledger.recover(id);
    if(recovered?.status==='itinerary_draft'||recovered?.status==='saved')return storedStatus(id,recovered);
   }
   throw error;
  }
 }
 function recoverRecordedStatus(id){
  if(!pilot||id!==pilot.requestId)return null;
  // Only read the artifacts through the authorized adapter. In particular
  // a GET cannot invoke pilot.start, reserve a provider charge, or rewrite
  // the persistent claim/report. Missing artifacts are still "not found".
  const {projection,...evidence}=pilot.recover(id);
  if(evidence.status==='ready'||evidence.status==='unavailable')return null;
  operator.record(evidence);
  if(evidence.status==='conditional_draft')return restoreRecordedDraft(id,projection);
  return {requestId:id,status:evidence.status==='unknown_outcome'?'unknown_outcome':'unavailable',
   ...(evidence.review?{review:evidence.review}:{})};
 }
 function readOnlyStatus(id){
  if(id!==recovery.requestId)return null;
  const stored=ledger.recover(id);
  if(stored?.status==='saved'||stored?.status==='itinerary_draft')return storedStatus(id,stored);
  return recovery;
 }
 function repairStatus(id){
  if(id!==repair.requestId)return null;
  const value=ledger.recover(id);
  if(value?.status==='saved'||value?.status==='itinerary_draft')return storedStatus(id,value);
  if(ledger.readJob(id))return {requestId:id,status:'unavailable'};
  if(repair.projection)return restoreRecordedDraft(id,repair.projection);
  return {requestId:id,status:'unavailable',...(repair.review?{review:repair.review}:{})};
 }
 function status(id){
  if(repair)return repairStatus(id);
  if(running.has(id))return {requestId:id,status:'running',stage:'planning'};
  if(recovery)return readOnlyStatus(id);
  const value=ledger.recover(id);
  if(value?.status==='unknown_outcome'&&durable){
   return recoverRecordedStatus(id)??storedStatus(id,value);
  }
  if(value?.status==='unknown_outcome'&&outcomes.has(id))return {requestId:id,status:outcomes.get(id)};
  if(value===null){
   // Do not extend the life of a draft already materialized in this host.
   if(durable&&id===pilot.requestId&&ledger.readJob(id))return {requestId:id,status:'unavailable'};
   if(contexts.has(id))return {requestId:id,status:'unavailable'};
   return recoverRecordedStatus(id);
  }
  return storedStatus(id,value);
 }
 async function execute(id,input){
  if(pilot){
   const {projection,...evidence}=await pilot.start(input);
   scope.assertLive();
   operator.record(evidence);
   if(evidence.status==='conditional_draft')ledger.complete(id,{tripId:randomUUID(),projected:projection});
   else outcomes.set(id,evidence.status==='unknown_outcome'?'unknown_outcome':'unavailable');
   return;
  }
  const projected=await runProjectedWholeReferenceFixture(input,{fetcher:(url,options)=>fetcher(url,options,contexts.get(id)?.ownedAppointments[0]),readOwnedAppointments:requestId=>{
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
  if(repair)return result({error:'CALIBRATION_REPAIR_NO_DISPATCH'},403);
  const context=pilot?operatorContext(raw,operator.input):syntheticContext(raw),id=context.normalized.requestId,previous=contexts.get(id);
  if(durable){
   const existing=status(id);
   if(existing)return result(existing);
  }
  if(pilot&&!previous&&pilot.recover(id).status==='unavailable')return result({requestId:id,status:'unavailable'});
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
  if(recovery)return result({...view,canApprove:false});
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
 function previewVisit(id,body){
  return result(ledger.previewVisitEdit(editCommand(id,body)));
 }
 function approveVisit(id,body){
  if(!body||typeof body!=='object'||Array.isArray(body))throw invalid();
  const {previewFingerprint,...command}=body;
  if(typeof previewFingerprint!=='string'||!/^[0-9a-f]{64}$/.test(previewFingerprint))throw invalid();
  return result(ledger.approveVisitEdit(editCommand(id,command),previewFingerprint));
 }
 return {start,status,readDraft,save,getModel,previewVisit,approveVisit,requestId:()=>repair?.requestId??recovery?.requestId??pilot?.requestId??randomUUID(),summaries:()=>ledger.list().map(trip=>summary(trip,clock()))};
}
function editCommand(id,body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.hasOwn(body,'tripId'))throw invalid();
 return {...body,tripId:id};
}
const routes=[
 ['GET',/^\/trips$/,()=>result([])],
 ['GET',/^\/itineraries\/request-id$/,(_req,_id,{journey})=>result({requestId:journey.requestId()})],
 ['POST',/^\/itineraries\/jobs$/,async(req,_id,ctx)=>{const body=await readBody(req);ctx.scope.assertLive();return ctx.journey.start(body)}],
 ['GET',jobPath,(_req,id,{journey})=>{const view=journey.status(id);return view?result(view):missing()}],
 ['GET',draftPath,(_req,id,{journey})=>journey.readDraft(id)],
 ['POST',savePath,async(req,id,ctx)=>{const body=await readBody(req);ctx.scope.assertLive();return ctx.journey.save(id,body)}],
 ['GET',/^\/me\/trips$/,(_req,_id,{journey})=>result({trips:journey.summaries()})],
 ['GET',modelPath,(_req,id,{journey})=>journey.getModel(id)],
 ['POST',visitPreviewPath,async(req,id,ctx)=>{const body=await readBody(req);ctx.scope.assertLive();return ctx.journey.previewVisit(id,body)}],
 ['POST',visitApprovePath,async(req,id,ctx)=>{const body=await readBody(req);ctx.scope.assertLive();return ctx.journey.approveVisit(id,body)}]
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
function accountSetup(path,sessions,db,clock,fetcher,tasks,operator){
 const ownerId=operator?WHOLE_PILOT_WEB_OWNER:randomUUID();
 sessions.provision(ownerId);
 // Reuse the existing schema bootstrap, not an alternate ledger.
 if(!operator?.recovery)openOwnedStore(path,{ownerId,clock}).close();
 const scope=createSessionScope({resolve:sessions.resolve,ownerId});
 const journey=ownerJourney({db,ownerId,scope,clock,fetcher,tasks,operator});
 const credential=sessions.issue(ownerId);
 return {ownerId,scope,journey,credential:{id:ownerId,token:tokenPrefix+credential.token,expiresAt:credential.expiresAt}};
}

function createLocalWholeServer({clock=Date.now,sessionClock=Date.now,operator=null}={}){
 const root=mkdtempSync(join(tmpdir(),'rihla-whole-http-')),path=operator?.tripPath??join(root,'fixture.sqlite');
 const tasks=new Set(),accounts=new Map(),credentials=[];
 let db,sessions,server,closed=false,closePromise,calls=0;
 const fetcher=(url,options,appointment)=>{calls++;return fixtureResponse(url,options,appointment)};
 async function close(){
  if(closePromise)return closePromise;
  closed=true;
  closePromise=(async()=>{
   if(server?.listening)await new Promise(resolve=>server.close(resolve));
   await Promise.allSettled(tasks);
   db?.close();sessions?.close();rmSync(root,{recursive:true,force:true});
  })();
  return closePromise;
 }
 try{
  sessions=openSessions(operator?.tripPath?':memory:':path,{clock:sessionClock});
  db=new DatabaseSync(path,{readOnly:Boolean(operator?.recovery)});
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
  for(let i=0;i<(operator?1:2);i++){
   const account=accountSetup(path,sessions,db,clock,fetcher,tasks,operator);
   accounts.set(account.ownerId,account);credentials.push(account.credential);
  }
  server=createServer(async(req,res)=>{
   try{
    if(closed)return reply(res,503,{error:'FIXTURE_CLOSED'});
    if(req.socket.remoteAddress!=='127.0.0.1')return reply(res,403,{error:'LOOPBACK_REQUIRED'});
    const route=safePath(req.url);
    if(route===null)return reply(res,404,{error:'NOT_FOUND'});
    if(req.method==='GET'&&route==='/health')return reply(res,200,operator?.health??health);
    const token=tokenFrom(req),account=token===null?null:accounts.get(sessions.resolve(token)?.id);
    if(!account)return reply(res,401,{error:'UNAUTHORIZED'});
    if(req.method==='POST'&&route==='/session/logout'){
     sessions.revoke(token);return reply(res,200,{status:'revoked'});
    }
    if(req.method!=='GET'&&operator?.recovery)return reply(res,403,{error:'CALIBRATION_READ_ONLY'});
    const out=await account.scope.run(token,()=>dispatch(req,route,account));
    if(closed||!sessions.resolve(token))return reply(res,401,{error:'SESSION_NOT_LIVE'});
    return reply(res,out.status,out.data);
   }catch{return reply(res,503,{error:'REFERENCE_FIXTURE_UNAVAILABLE'})}
  });
  server.requestTimeout=120000;server.headersTimeout=15000;
  return Object.freeze({accounts:credentials,close,
   ...(operator?{pilotEvidence:operator.evidence,tripStoragePersistent:Boolean(operator.tripPath)}:{generationCalls:()=>calls}),
   ...(operator?.repair?{generationCalls:()=>calls}:{}),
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

// The standard test host cannot be switched to a live provider by an option.
export function createWholeReferenceFixtureServer({clock=Date.now,sessionClock=Date.now}={}){
 return createLocalWholeServer({clock,sessionClock});
}
function operatorRecovery(config,preflight,fetcher){
 if(!liveCalibration(config)||calibrationApproval(config,preflight,fetcher))return null;
 const recovery=expiredCalibrationRecovery(config,preflight,fetcher);
 if(!recovery)throw fail('PILOT_OWNER_APPROVAL_REQUIRED');
 return recovery;
}
// Explicit local operator entry point, only the approved public benchmark.
// The caller controls the trusted environment; no HTTP request can configure
// the provider, session, usage ledger, artifact path or another case.
export function createWholeReferenceOperatorServer({env=process.env,clock=Date.now,sessionClock=Date.now,
 fetcher=globalThis.fetch,ledger}={}){
 const config={...env},testTransport=fetcher!==globalThis.fetch;
 if(config[REHEARSAL]&&(!testTransport||config[REHEARSAL]!==fetcher))throw invalid();
 if(testTransport?!ledger:ledger!==undefined)throw invalid();
 const preflight=wholePilotPreflight(config),{configuration}=preflight;
 const recovery=operatorRecovery(config,preflight,fetcher);
 const tripPath=wholeOperatorTripPath(config,{testTransport,readOnly:Boolean(recovery)});
 let evidence=null;
 const operator={input:wholeReferencePilotCase(config).input,options:recovery?null:{env:config,fetcher,ledger},tripPath,recovery,
  health:{...health,mode:'whole-reference-operator-pilot',
   ...(liveCalibration(config)?{liveCalibrationRun:preflight.approvedRunId}:{}),
   providerResponses:testTransport?'operator-pilot-test':'operator-pilot',
   database:tripPath?'persistent_sqlite':health.database,
   ...(recovery?{calibrationReadOnly:true}:{}),
   openaiConfigured:!recovery&&!testTransport&&configuration.keyConfigured},
  record:value=>{evidence=structuredClone(value)},evidence:()=>structuredClone(evidence)};
 return createLocalWholeServer({clock,sessionClock,operator});
}

// Separate non-dispatchable local repair host. The original pair is read
// once; all writes use the normal owner ledger in temporary private storage.
// No paid authorization, original usage DB or provider transport is opened.
function createConsumedRepairServer({directory,claimSha256,reportSha256,clock=Date.now,sessionClock=Date.now}={},readRepair){
 const repair=readRepair({directory,claimSha256,reportSha256});
 const operator={input:repair.input,repair,tripPath:null,
  health:{...health,mode:'whole-reference-operator-pilot',liveCalibrationRun:repair.runId,
   providerResponses:'operator-pilot-recorded',calibrationRepair:true},
  evidence:()=>structuredClone(repair.evidence)};
 return createLocalWholeServer({clock,sessionClock,operator});
}

export function createCal04RepairServer(options){return createConsumedRepairServer(options,readCal04Repair)}
export function createCal05RepairServer(options){return createConsumedRepairServer(options,readCal05Repair)}

export function createCal06RepairServer(options){return createConsumedRepairServer(options,readCal06Repair)}

export function createCal07RepairServer(options){return createConsumedRepairServer(options,readCal07Repair)}

export function createCal08RepairServer(options){return createConsumedRepairServer(options,readCal08Repair)}
