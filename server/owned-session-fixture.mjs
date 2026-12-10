// #19: loopback-only synthetic integration fixture. No public provisioning,
// real accounts, provider network, or production credentials.
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from './owned-store.mjs';
import {openSessions} from './account-sessions.mjs';
import {createServer} from './index.mjs';
import {fixtureFetch} from './device-fixture.mjs';
import {generationJobPath,handleGenerationJobHttp} from './generation-job-http.mjs';
import {createItineraryGeneration} from './itinerary-generation.mjs';
import {generationWorkerStore} from './generation-worker-auth.mjs';
import {createGenerationQueueDispatch} from './generation-queue-dispatch.mjs';
import {startGenerationQueueSchedule} from './generation-queue-schedule.mjs';
import {createSessionScope} from './session-scope.mjs';
import {handleFixturePrivacy,privacyCancelId,privacyExportId} from './privacy-fixture-http.mjs';
import {openFixtureDeletionRunner} from './privacy-delete-runner.mjs';
import {openFixtureBackups} from './privacy-backup-lifecycle.mjs';
import {startFixturePrivacyMaintenance} from './privacy-maintenance.mjs';
import {handleFixtureBookingInbox} from './booking-inbox-fixture-http.mjs';
import {bookingAssociationFixturePath,handleBookingAssociationFixture} from './booking-association-fixture-http.mjs';
import {createBookingRequestService} from './booking-request-service.mjs';
import {bookingRequestPath,handleBookingRequestHttp} from './booking-request-http.mjs';
import {createSyntheticMailIntake} from './booking-mail-intake.mjs';
import {returnPlanFixturePath,handleReturnPlanFixture} from './return-plan-fixture-http.mjs';

function jsonReply(res,status,body){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(body));
}
function reply(res,status,error){
 return jsonReply(res,status,error?{error}:{status:'revoked'});
}
const fixtureTokenPrefix='rihla-fixture-';
function fixtureSessionToken(req){
 const auth=req.headers.authorization;
 if(typeof auth!=='string'||!/^Bearer rihla-fixture-[0-9a-f]{64}$/.test(auth)||req.headersDistinct.authorization?.length!==1)return null;
 return auth.slice(7+fixtureTokenPrefix.length);
}
function configuredBookingService(booking,scope,store,id,clock){
 if(!booking){return null}
 const guarded=scope.guardStore(store);
 const dispatch=booking.dispatch?request=>booking.dispatch({ownerId:id,store:guarded,request,scope}):undefined;
 return createBookingRequestService({store:guarded,directory:booking.directory,clock,dispatch,canSend:request=>scope.authorized()&&booking.canSend?.(id,request)===true});
}
const recoveryServices=['discover','extract','enrich','inspect','reconcile','supplement','lookupIndex'];
const recoveryEnv=Object.freeze({RIHLA_GENERATION_ENABLED:'1',RIHLA_GENERATION_HOSTS:'agenda.example.org'});
function validateFixtureRecovery(recovery,schedule,researcher){
 if(recovery===null){return}
 if(!schedule||researcher!==undefined||typeof recovery.prepare!=='function'||recoveryServices.some(k=>typeof recovery.services?.[k]!=='function')){throw new Error('FIXTURE_GENERATION_RECOVERY_INVALID')}
}
function prepareRecovery(accounts,recovery){
 if(recovery===null){return}
 let index=0;
 for(const account of accounts.values()){recovery.prepare(account.store,index++)}
}
function configuredGenerationSchedule(config,accounts,sessions,clock,researcher,recovery){
 if(config===null)return null;
 const dispatches=[...accounts.entries()].map(([ownerId,account])=>{
  const recovering=recovery!==null;
  const store=generationWorkerStore({store:account.store,ownerId,isAccountLive:sessions.isAccountLive,allowRecovery:recovering});
  const generation=createItineraryGeneration({store,clock,durableDrafts:true,...(recovering?{fencedRecovery:true,journeyServices:Object.fromEntries(recoveryServices.map(k=>[k,recovery.services[k]])),env:recoveryEnv}:{researcher,env:Object.freeze({})}),fetcher:async()=>{throw new Error('OWNED_SESSION_FIXTURE_NETWORK_DISABLED')}});
  const dispatch=createGenerationQueueDispatch({store,generation,recoverInterruptedOnStartup:recovering});
  account.generationDispatch=dispatch;
  return dispatch;
 });
 return startGenerationQueueSchedule({...config,dispatches});
}
function fixtureProviderConfig(syntheticMaps){
 if(typeof syntheticMaps!=='boolean')throw new Error('FIXTURE_MAP_MODE_INVALID');
 if(syntheticMaps)return {env:Object.freeze({GOOGLE_MAPS_API_KEY:'synthetic-not-a-provider-key'}),fetcher:fixtureFetch};
 return {env:Object.freeze({}),fetcher:async()=>{throw new Error('OWNED_SESSION_FIXTURE_NETWORK_DISABLED')}};
}
function fixtureRouteAllowed(req,path,raw,syntheticMaps){
 if(/^\/(?:trips|itineraries)(?:\/|$)/.test(path))return true;
 if(path==='/me/preferences'&&['GET','PUT'].includes(req.method))return true;
 if(path==='/me/trips'&&req.method==='GET')return true;
 return syntheticMaps&&req.method==='POST'&&['/places/preview','/routes/preview'].includes(raw);
}
function validateFixturePreviews(bookingAssociationPreview,returnPlanPreview){
 if(typeof bookingAssociationPreview!=='boolean'){throw new Error('FIXTURE_ASSOCIATION_MODE_INVALID')}
 if(typeof returnPlanPreview!=='boolean')throw new Error('FIXTURE_RETURN_MODE_INVALID');
}
function returnFixtureRoute(req,res,{account,token,returnPlanPreview,privacyClock}){
 if(!returnPlanPreview)return reply(res,404,'NOT_FOUND');
 return account.scope.run(token,()=>handleReturnPlanFixture(req,res,{scope:account.scope,store:account.store,clock:privacyClock}));
}
function associationFixtureRoute(req,res,{account,token,bookingAssociationPreview}){
 if(!bookingAssociationPreview){return reply(res,404,'NOT_FOUND')}
 return account.scope.run(token,()=>handleBookingAssociationFixture(req,res,account.scope,account.store));
}
function generationFixtureRoute(req,res,{path,account,token}){
 if(!account.generationDispatch)return reply(res,404,'NOT_FOUND');
 return account.scope.run(token,()=>handleGenerationJobHttp(req,res,{path,scope:account.scope,store:account.scope.guardStore(account.store),isRunning:account.generationDispatch.isRunning,isRecoveryQueued:account.generationDispatch.isRecoveryQueued}));
}
function inboxFixtureRoute(req,res,{raw,account,token}){
 if(raw.includes('?')){return reply(res,400,'BOOKING_INBOX_QUERY_INVALID')}
 return account.scope.run(token,()=>handleFixtureBookingInbox(res,account.scope,account.store));
}
function ownerSpecialHandler(method,path){
 if(method==='GET'&&path==='/me/booking-inbox')return inboxFixtureRoute;
 if(returnPlanFixturePath(path))return returnFixtureRoute;
 if(bookingAssociationFixturePath(path))return associationFixtureRoute;
 if(generationJobPath(path))return generationFixtureRoute;
 if(bookingRequestPath(path))return (req,res,{account,token})=>account.scope.run(token,()=>handleBookingRequestHttp(req,res,account.scope,account.bookingService));
 const privacy=method==='GET'&&(path==='/me/privacy'||privacyExportId(path)!==null)||method==='POST'&&(path==='/me/privacy/requests'||privacyCancelId(path)!==null);
 if(privacy)return (req,res,{account,token})=>account.scope.run(token,()=>handleFixturePrivacy(req,res,account.scope,account.store));
 return null;
}
function provisionFixtureAccounts({accounts,sessions,dbPath,privacyClock,booking,generationSchedule,providerConfig,planningClock,generationResearcher}){
 const credentials=[];
 for(let i=0;i<2;i++){
  const id=randomUUID();sessions.provision(id);
  const credential=sessions.issue(id),store=openOwnedStore(dbPath,{ownerId:id,clock:privacyClock,messageCrypto:booking?.messageCrypto});
  try{
   // An internal credential is distinct from every user session.
   const internalToken=randomBytes(32).toString('hex');
   const scope=createSessionScope({resolve:sessions.resolve,ownerId:id});
   const inner=createServer({store:scope.guardStore(store),requestAuthorized:scope.authorized,durableGenerationDrafts:generationSchedule!==null,token:internalToken,...providerConfig,planningClock,
    ...(generationResearcher?{generationResearcher}:{})});
   const listener=inner.listeners('request')[0];
   if(typeof listener!=='function')throw new Error('OWNED_SESSION_HANDLER_MISSING');
   const bookingService=configuredBookingService(booking,scope,store,id,privacyClock);
   accounts.set(id,{store,internalToken,listener,scope,bookingService});credentials.push({id,...credential,token:fixtureTokenPrefix+credential.token});
  }catch(e){store.close();throw e}
 }
 return credentials;
}
export function createOwnedSessionFixture({planningClock=Date.now,sessionClock=Date.now,privacyClock=Date.now,generationResearcher,maintenance=null,mailIntake=null,booking=null,generationSchedule=null,generationRecovery=null,syntheticMaps=false,bookingAssociationPreview=false,returnPlanPreview=false}={}){
 validateFixturePreviews(bookingAssociationPreview,returnPlanPreview);
 const providerConfig=fixtureProviderConfig(syntheticMaps);
 validateFixtureRecovery(generationRecovery,generationSchedule,generationResearcher);
 if(generationSchedule!==null&&generationRecovery===null&&typeof generationResearcher!=='function'){throw new Error('FIXTURE_GENERATION_RESEARCHER_REQUIRED')}
 const root=mkdtempSync(join(tmpdir(),'rihla-owned-session-')),accounts=new Map();
 let sessions,deletion,backups,scheduled,intake,intakeDb,closed=false,generationScheduler,cleanupPending;
 const dbPath=join(root,'accounts.sqlite');
 function finishCleanup(){
  backups?.close();intake?.close();intakeDb?.close();
  for(const account of accounts.values())account.store.close();
  deletion?.close();sessions?.close();rmSync(root,{recursive:true,force:true});
 }
 function cleanup(){
  if(closed)return cleanupPending;
  closed=true;scheduled?.stop();
  if(generationScheduler){
   cleanupPending=generationScheduler.stop().then(finishCleanup);
   return cleanupPending;
  }
  finishCleanup();
 }
 try{
  sessions=openSessions(dbPath,{clock:sessionClock});
  const credentials=provisionFixtureAccounts({accounts,sessions,dbPath,privacyClock,booking,generationSchedule,providerConfig,planningClock,generationResearcher});
  const key=randomBytes(32),journalPath=join(root,'erasure-journal.sqlite');
  try{
   deletion=openFixtureDeletionRunner(dbPath,{clock:privacyClock,key,journalPath,createJournal:true});
   if(maintenance?.backupEveryMs!==undefined){backups=openFixtureBackups(join(root,'backups'),{livePath:dbPath,journalPath,key,clock:privacyClock})}
  }finally{key.fill(0)}
  if(mailIntake!==null){
   intakeDb=new DatabaseSync(dbPath);
   intakeDb.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
   intake=createSyntheticMailIntake(intakeDb,{...mailIntake,clock:privacyClock});
  }
  if(maintenance!==null){scheduled=startFixturePrivacyMaintenance({...maintenance,runner:deletion,backups,clock:privacyClock})}
  // Synthetic pre-start journal only: never call this from a request.
  prepareRecovery(accounts,generationRecovery);
  generationScheduler=configuredGenerationSchedule(generationSchedule,accounts,sessions,planningClock,generationResearcher,generationRecovery);
  const server=http.createServer((req,res)=>{
   try{
    if(closed)return reply(res,503,'FIXTURE_CLOSED');
    if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))return reply(res,403,'LOOPBACK_REQUIRED');
    // Health is public only on this loopback fixture; no account facts or keys.
    if(req.method==='GET'&&req.url==='/health')return jsonReply(res,200,{status:'ok',mode:'synthetic-owned-session-fixture',fixture:true,openaiConfigured:false,mapsConfigured:false,providerResponses:'synthetic'});
    const token=fixtureSessionToken(req);
    if(token===null)return reply(res,401,'UNAUTHORIZED');
    const principal=sessions.resolve(token),account=accounts.get(principal?.id);
    if(!account)return reply(res,401,'UNAUTHORIZED');
    const raw=String(req.url??'');
    if(!raw.startsWith('/')||raw.startsWith('//'))return reply(res,404,'NOT_FOUND');
    const path=new URL(raw,'http://localhost').pathname;
    if(path!==raw.split('?')[0])return reply(res,404,'NOT_FOUND');
    if(path==='/session/logout'&&req.method==='POST'){
     sessions.revoke(token);return reply(res,200);
    }
    const special=ownerSpecialHandler(req.method,path);
    if(special)return special(req,res,{path,raw,account,token,returnPlanPreview,bookingAssociationPreview,privacyClock});
    if(!fixtureRouteAllowed(req,path,raw,syntheticMaps)){return reply(res,404,'NOT_FOUND')}
    // Route only by authenticated session. No client-supplied owner ID
    // is used. The downstream legacy adapter sees its private credential.
    req.headers.authorization='Bearer '+account.internalToken;
    return account.scope.run(token,()=>account.listener(req,res));
   }catch{return reply(res,503,'SESSION_UNAVAILABLE')}
  });
  server.once('close',cleanup);
  return {server,accounts:credentials,cleanup,...(generationScheduler?{runGenerationSchedule:generationScheduler.tick,generationScheduleStatus:generationScheduler.status}:{}),...(intake?{receiveSyntheticMail:(raw,auth)=>intake.receive(raw,auth)}:{}),runPrivacyMaintenance:()=>deletion.run(),maintenanceStatus:()=>scheduled?.status()??null,inspectOwner(id,fn){
   const account=accounts.get(id);
   if(!account){throw Error('FIXTURE_ACCOUNT_UNKNOWN')}
   return fn(account.store,dbPath);
  }};
 }catch(e){cleanup();throw e}
}
