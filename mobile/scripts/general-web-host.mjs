// Isolated web rehearsal. No model transport, environment credential or case profile.
import {createServer} from 'node:http';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {isDeepStrictEqual} from 'node:util';
import {openSessions} from '../../server/account-sessions.mjs';
import {openOwnedStore} from '../../server/owned-store.mjs';
import {wholeReferenceLedgerAccess} from '../../server/reference-whole-journey-ledger.mjs';
import {openGeneralCalibrationRehearsalAccess} from '../../server/reference-general-rehearsal-access.mjs';
import {startFlexiblePilotStaticWeb} from '../../server/flexible-pilot-web-static.mjs';
import {syntheticProgram} from './general-synthetic-program.mjs';

const denied=(status=409)=>Object.assign(new Error('Rehearsal refused'),{status});
function summary({id,revision,journey:j}){
 const days=j.referencePlan.days;
 return {id,revision,kind:'private_reference_trip',destination:j.stops.map(s=>s.city).join(' — '),
  phase:'before',startDate:j.startDate,endDate:j.endDate,zone:days[0].zone,
  travelers:j.travelers.adults+j.travelers.children,travelerParty:j.travelers,
  stages:{plan:{done:days.length,total:days.length},book:{done:null,total:null},link:{done:null,total:null},
   manage:{done:null,total:null}},actionCount:0,image:null};
}
function publicState(state){
 const {result,...view}=state;
 return view;
}
function rehearsal(directory,db,ownerId){
 const options={testOnly:true,model:'gpt-6.2-sol'};
 let access=openGeneralCalibrationRehearsalAccess(directory,{...options,syntheticResponse:{unavailable:true}});
 const owner=()=>access.forOwner(ownerId);
 const session=owner().createSession(),id=session.requestId;
 let program,reviewed,executions=0;
 const ledger=wholeReferenceLedgerAccess(db,{ownerId,referenceFixtures:true,readContext:key=>key===id?program?.context:null});
 function prepare({input,binding}){
  if(input?.requestId!==id)throw denied(404);
  const before=owner().preview(input);
  if(!isDeepStrictEqual(before.binding,binding))throw denied();
  if(before.locked)return publicState(before);
  if(before.status!=='preview'||before.contractGaps.length)throw denied(422);
  const prepared=syntheticProgram(input);
  const locked=owner().finalize(input,binding);
  if(!locked.locked||locked.status!=='preview_locked')throw denied();
  program=prepared;
  return publicState(locked);
 }
 function run({requestId,binding}){
  if(!program||requestId!==id)throw denied();
  const current=owner().recover(id);
  if(!isDeepStrictEqual(binding,current.binding))throw denied();
  if(current.status!=='preview_locked')return publicState(current);
  // Reopen the same owner ledger with the trusted synthetic result selected
  // for this locked input. No client-provided response is accepted.
  const runner=openGeneralCalibrationRehearsalAccess(directory,{...options,reopen:true,syntheticResponse:program.projected});
  try{
   const state=runner.forOwner(ownerId).rehearse(id,binding);
   if(state.status==='completed')executions++;
   return publicState(state);
  }finally{runner.close()}
 }
 function draft(){
  const state=owner().recover(id);
  if(state.status!=='completed'||state.result?.origin!=='injected_rehearsal'||!program)throw denied();
  if(ledger.claim(id).created)ledger.complete(id,{tripId:randomUUID(),projected:state.result.response});
  const {snapshotFingerprint,...view}=ledger.recover(id);
  if(view.status!=='itinerary_draft')throw denied();
  reviewed={tripId:view.trip.id,expectedFingerprint:snapshotFingerprint};
  return view;
 }
 function get(path){
  if(path==='/rehearsal/session'||path==='/rehearsal/recover')return publicState(owner().recover(id));
  if(path==='/me/trips')return {trips:ledger.list().map(summary)};
  if(path==='/health')return {providerResponses:'synthetic',fixture:true,openaiConfigured:false};
  if(path==='/itineraries/'+id)return draft();
  const match=/^\/trips\/([a-f0-9-]+)\/model$/.exec(path);
  if(match&&ledger.get(match[1]))return ledger.get(match[1]);
  throw denied(404);
 }
 function post(path,body){
  if(path==='/rehearsal/preview'&&body?.requestId===id)return publicState(owner().preview(body));
  if(path==='/rehearsal/finalize')return prepare(body);
  if(path==='/rehearsal/rehearse')return run(body);
  if(path==='/itineraries/'+id+'/approve'&&reviewed)return ledger.approve(id,{...reviewed,approval:body});
  const match=/^\/trips\/([a-f0-9-]+)\/reference-visit-edit\/(preview|approve)$/.exec(path);
  if(!match||body?.tripId!==undefined)throw denied(404);
  const {previewFingerprint,...fields}=body,command={...fields,tripId:match[1]};
  return match[2]==='preview'?ledger.previewVisitEdit(command):ledger.approveVisitEdit(command,previewFingerprint);
 }
 return {get,post,executions:()=>executions,close:()=>access.close()};
}
async function payload(req){
 if(req.headers['content-type']?.split(';')[0]!=='application/json')throw denied(415);
 let body='';
 req.setEncoding('utf8');
 for await(const chunk of req){body+=chunk;if(body.length>65536)throw denied(413)}
 return JSON.parse(body);
}
function send(res,status,data){
 res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(data));
}
export async function openGeneralWeb(directory,{loseResponse=false}={}){
 const root=realpathSync(mkdtempSync(join(tmpdir(),'rihla-preview-')));
 const path=join(root,'trips.sqlite'),ownerId=randomUUID();
 const sessions=openSessions(path);
 sessions.provision(ownerId);
 openOwnedStore(path,{ownerId,clock:Date.now}).close();
 const db=new DatabaseSync(path);
 db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
 const api=rehearsal(root,db,ownerId);
 let ticket=randomBytes(32).toString('hex'),base;
 const server=createServer(async(req,res)=>{
  try{
   if(req.socket.remoteAddress!=='127.0.0.1')throw denied(403);
   if(req.method==='POST'&&req.url==='/rehearsal/login'&&ticket&&req.headers.authorization==='Bearer '+ticket){
    ticket=null;
    const credential=sessions.issue(ownerId);
    res.setHeader('Set-Cookie','rihla_rehearsal='+credential.token+'; HttpOnly; SameSite=Strict; Path=/');
    return send(res,200,{authenticated:true});
   }
   const token=req.headers.cookie?.match(/(?:^|; )rihla_rehearsal=([^;]+)/)?.[1];
   if(!token||sessions.resolve(token)?.id!==ownerId)throw denied(401);
   if(req.method==='GET')return send(res,200,api.get(req.url));
   if(req.method!=='POST'||req.headers.origin!==base)throw denied(403);
   const body=await payload(req);
   if(sessions.resolve(token)?.id!==ownerId)throw denied(401);
   const answer=api.post(req.url,body);
   if(loseResponse&&req.url==='/rehearsal/rehearse'){
    loseResponse=false;res.destroy();return;
   }
   send(res,200,answer);
  }catch(error){send(res,error.status??422,{error:'REHEARSAL_REFUSED'})}
 });
 function close(){
  server.close();server.closeAllConnections();api.close();db.close();sessions.close();
  rmSync(root,{recursive:true,force:true});
 }
 try{
  base=await startFlexiblePilotStaticWeb({server},resolve(directory),{port:0});
  return {base,ticket,close,executions:api.executions};
 }catch(error){close();throw error}
}
