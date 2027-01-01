import {openStoredPhotos} from './stored-answer-photos.mjs';
import {optionEdit,previewFailure} from './traveler-answer-session.mjs';
// Authenticated loopback only. The launcher supplies the owner session.
import {createServer} from 'node:http';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';


import {openSessions} from '../../server/account-sessions.mjs';
import {conversionWeb} from './date-conversion-web.mjs';
import {sessionTrips,hasConversion} from './general-session-trips.mjs';
import {operatorSession,rehearsalSession} from './general-operator-session.mjs';
import {startFlexiblePilotStaticWeb} from '../../server/flexible-pilot-web-static.mjs';

const denied=(status=409)=>Object.assign(new Error('Rehearsal refused'),{status});
function publicState(state){
 const {mode,status,requestId,runId,locked,binding,inputFingerprint,requestFingerprint,contractGaps,networkExecuted,dispatchApproved}=state;
 const view={mode,status,requestId,runId,locked,binding,inputFingerprint,requestFingerprint,contractGaps,networkExecuted,dispatchApproved};
 const native=state.taskIdentity?.strategy==='traveler_answer'&&state.status==='completed';
 return {...view,receipt:state.receipt,review:state.review,...(native?{travelerAnswer:true}:{})};
}
function travelerApi(host){
 const present=state=>({...publicState(state),...(host.answerEntry?{answerEntry:true}:{}),...(!state.locked&&host.previousOrigin?{previousOrigin:host.previousOrigin}:{}),recoveryOnly:host.recoveryOnly===true,testOnly:host.testOnly===true});

 const trips=sessionTrips(host);
 const dates=host.dates?conversionWeb(host):null;
 async function get(path){
  if(dates&&path.startsWith('/general/dates/'))return dates.recover(path.slice('/general/dates/'.length));
  if(path===host.path||path==='/general/sessions/'+host.id)return present(await host.recover());
  if(path==='/me/trips')return trips.list();
  if(path==='/health'&&host.mode==='rehearsal')return {providerResponses:'synthetic',fixture:true,openaiConfigured:false};
  if(path==='/itineraries/'+host.id)return trips.draft();
  const match=/^\/trips\/([a-f0-9-]+)\/model$/.exec(path);
  if(match)return trips.model(match[1]);
  throw denied(404);
 }
 async function post(path,body){
  if(path==='/general/sessions')return present(await host.recover());
  if(host.recoveryOnly&&await hasConversion(host))throw denied(403);
  if(dates&&path.startsWith('/general/dates/'))return dates.post(path.slice('/general/dates/'.length),body);
  if(path==='/general/trips/edit-preview')return optionEdit(host,id=>trips.model(id,false),false,body);
  if(path==='/general/trips/edit-approve')return optionEdit(host,id=>trips.model(id,false),true,body);
  const promotion=/^\/trips\/([a-f0-9-]+)\/approve-draft$/.exec(path);
  if(promotion)return trips.promote(promotion[1],body);
  if(path==='/itineraries/'+host.id+'/approve')return trips.save(body);
  const match=/^\/trips\/([a-f0-9-]+)\/reference-visit-edit\/(preview|approve)$/.exec(path);
  if(match)return trips.edit(match[1],match[2],body);
  if(host.recoveryOnly)throw denied(403);
  if(path==='/general/preview')return present(await host.preview(body.input));
  if(path==='/general/finalize')return present(await host.finalize(body));
  if(path==='/general/run')return present(await host.run(body));
  throw denied(404);
 }
 return {get,post,readPhoto:host.photos?.read,executions:host.executions,close:host.close};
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
async function serveRead(req,res,api,authenticated){
 if(!api.readPhoto||!req.url.startsWith('/general/test-photo/'))return send(res,200,await api.get(req.url));
 if(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')throw denied(403);
 const png=await api.readPhoto(req.url);
 if(!png)throw denied(404);
 if(!authenticated())throw denied(401);
 res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
  'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer'});
 res.end(png);
}
function lossStage(path,body){
 if(path.startsWith('/general/dates/'))return 'dates-'+path.split('/').at(-1);
 if(path.endsWith('/approve-draft'))return 'promote';
 if(path==='/general/finalize')return 'finalize';
 if(path==='/general/run')return 'run';
 if(path.endsWith('/reference-visit-edit/approve'))return 'edit';
 if(path==='/general/trips/edit-approve'){
  const kind=body.command?.kind;
  return ['remove_activity','replace_activity'].includes(kind)?kind:'option';
 }
 if(path.startsWith('/itineraries/')&&path.endsWith('/approve'))return 'save';
 return null;
}
async function libraryMedia(view,index){
 const {travelerAnswerMedia}=await import('../../server/reference-traveler-answer-media.mjs');
 return travelerAnswerMedia(view,index);
}
export function openGeneralOperatorWeb(directory,session,{dropStages=[],recoveryOnly=false,testOnly=false,answerEntry=false,libraryIndex}={}){
 // The trusted test launcher owns the optional public index and its lifetime.
 // Never read image bindings, database paths or credentials from the browser.
 const media=testOnly===true&&answerEntry===true&&libraryIndex?{libraryIndex,travelerAnswerMedia:libraryMedia}:{};
 return serve(directory,async()=>{
  const photos=await openStoredPhotos(session,media.libraryIndex);
  const dates=testOnly===true&&answerEntry===true&&!recoveryOnly?session.dates:null;
  return Object.assign(await operatorSession(session),{recoveryOnly,testOnly,answerEntry,photos,dates},media);
 },dropStages);
}
export function openGeneralWeb(directory,{loseResponse=false}={}){
 return serve(directory,async(root,ownerId)=>{
  const {openRehearsal}=await import('./general-rehearsal-client.mjs');
  return rehearsalSession(await openRehearsal(root,ownerId));
 },loseResponse?['run','save','edit']:[]);
}
async function serve(directory,open,dropStages){
 const dropped=[];
 const losses=new Set(dropStages);
 const root=realpathSync(mkdtempSync(join(tmpdir(),'rihla-preview-')));
 const path=join(root,'trips.sqlite'),ownerId=randomUUID();
 const sessions=openSessions(path);
 sessions.provision(ownerId);
 let api;
 try{api=travelerApi(await open(root,ownerId))}
 catch(error){sessions.close();rmSync(root,{recursive:true,force:true});throw error}
 let ticket=randomBytes(32).toString('hex'),base;
 const server=createServer(async(req,res)=>{
  try{
   if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==new URL(base).host)throw denied(403);
   if(req.method==='POST'&&req.url==='/general/login'&&ticket&&req.headers.authorization==='Bearer '+ticket){
    ticket=null;
    const credential=sessions.issue(ownerId);
    res.setHeader('Set-Cookie','rihla_rehearsal='+credential.token+'; HttpOnly; SameSite=Strict; Path=/');
    return send(res,200,{authenticated:true});
   }
   const token=/(?:^|; )rihla_rehearsal=([^;]+)/.exec(req.headers.cookie??'')?.[1];
   if(!token||sessions.resolve(token)?.id!==ownerId)throw denied(401);
   if(req.method==='GET')return await serveRead(req,res,api,()=>sessions.resolve(token)?.id===ownerId);
   if(req.method!=='POST'||req.headers.origin!==base)throw denied(403);
   const body=await payload(req);
   if(sessions.resolve(token)?.id!==ownerId)throw denied(401);
   const answer=await api.post(req.url,body);
   const stage=lossStage(req.url,body);
   if(losses.delete(stage)){
    dropped.push(stage);
    res.writeHead(200,{'Content-Type':'application/json','Content-Length':'256'});
    res.write('{',()=>res.destroy());return;
   }
   send(res,200,answer);
  }catch(error){send(res,error.status??422,previewFailure(error))}
 });
 async function close(){
  server.close();server.closeAllConnections();await api.close();sessions.close();
  rmSync(root,{recursive:true,force:true});
 }
 try{
  base=await startFlexiblePilotStaticWeb({server},resolve(directory),{port:0});
  return {base,ticket,close,executions:api.executions,dropped:()=>[...dropped]};
 }catch(error){await close();throw error}
}
