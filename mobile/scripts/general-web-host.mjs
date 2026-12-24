// Isolated web rehearsal. No model transport, environment credential or case profile.
import {createServer} from 'node:http';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

import {openSessions} from '../../server/account-sessions.mjs';
import {openOwnedStore} from '../../server/owned-store.mjs';
import {wholeReferenceLedgerAccess} from '../../server/reference-whole-journey-ledger.mjs';
import {openRehearsal} from './general-rehearsal-client.mjs';
import {startFlexiblePilotStaticWeb} from '../../server/flexible-pilot-web-static.mjs';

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
async function rehearsal(directory,db,ownerId){
 const host=await openRehearsal(directory,ownerId),id=host.id;
 let program,reviewed;
 const ledger=wholeReferenceLedgerAccess(db,{ownerId,referenceFixtures:true,readContext:key=>key===id?program?.context:null});
 async function draft(){
  const recorded=await host.result();
  if(recorded.claims.schemaVersion===4)throw denied(409);
  if(ledger.claim(id).created)ledger.complete(id,{tripId:randomUUID(),projected:program.projected});
  const {snapshotFingerprint,...view}=ledger.recover(id);
  if(view.status!=='itinerary_draft')throw denied();
  reviewed={tripId:view.trip.id,expectedFingerprint:snapshotFingerprint};
  return view;
 }
 async function get(path){
  if(path===host.path)return publicState(await host.recover());
  if(path==='/me/trips')return {trips:ledger.list().map(item=>summary(item))};
  if(path==='/health')return {providerResponses:'synthetic',fixture:true,openaiConfigured:false};
  if(path==='/itineraries/'+id)return draft();
  const match=/^\/trips\/([a-f0-9-]+)\/model$/.exec(path);
  if(match&&ledger.get(match[1]))return ledger.get(match[1]);
  throw denied(404);
 }
 async function post(path,body){
  if(path.startsWith('/rehearsal/'))return publicState(await host.post(path,body));
  if(path==='/itineraries/'+id+'/approve'&&reviewed)return ledger.approve(id,{...reviewed,approval:body});
  const match=/^\/trips\/([a-f0-9-]+)\/reference-visit-edit\/(preview|approve)$/.exec(path);
  if(!match||body?.tripId!==undefined)throw denied(404);
  const {previewFingerprint,...fields}=body,command={...fields,tripId:match[1]};
  return match[2]==='preview'?ledger.previewVisitEdit(command):ledger.approveVisitEdit(command,previewFingerprint);
 }
 return {get,post,executions:host.executions,close:host.close};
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
 const api=await rehearsal(root,db,ownerId);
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
   const token=/(?:^|; )rihla_rehearsal=([^;]+)/.exec(req.headers.cookie??'')?.[1];
   if(!token||sessions.resolve(token)?.id!==ownerId)throw denied(401);
   if(req.method==='GET')return send(res,200,await api.get(req.url));
   if(req.method!=='POST'||req.headers.origin!==base)throw denied(403);
   const body=await payload(req);
   if(sessions.resolve(token)?.id!==ownerId)throw denied(401);
   const answer=await api.post(req.url,body);
   if(loseResponse&&req.url==='/rehearsal/run'){
    loseResponse=false;
    res.writeHead(200,{'Content-Type':'application/json','Content-Length':'256'});
    res.write('{',()=>res.destroy());return;
   }
   send(res,200,answer);
  }catch(error){send(res,error.status??422,{error:'REHEARSAL_REFUSED'})}
 });
 async function close(){
  server.close();server.closeAllConnections();await api.close();db.close();sessions.close();
  rmSync(root,{recursive:true,force:true});
 }
 try{
  base=await startFlexiblePilotStaticWeb({server},resolve(directory),{port:0});
  return {base,ticket,close,executions:api.executions};
 }catch(error){await close();throw error}
}
