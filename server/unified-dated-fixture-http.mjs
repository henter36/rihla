// #598 / #786: isolated device host only. No generation, provider or production routes.
import {createUnifiedFixtureDatabase,openBackgroundProofDatabase} from './unified-fixture-database.mjs';
import {createDatedFixtureSession} from './unified-dated-fixture-context.mjs';
import {matchesUnifiedFixtureShape} from './unified-saved-fixture-reader.mjs';

const root='/unified-dated-destination-fixture';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const errors=new Map([
 ['SESSION_NOT_LIVE',[401,'SESSION_NOT_LIVE']],
 ['DATED_FIXTURE_SCOPE_REQUIRED',[403,'CONTEXT_NOT_AUTHORIZED']],
 ['DATED_FIXTURE_SAVE_STALE',[409,'REQUEST_CONFLICT']],
 ['DATED_FIXTURE_REVIEW_REQUIRED',[422,'REVIEW_REQUIRED']],
 ['INVALID_REQUEST',[400,'INVALID_REQUEST']]
]);
function bad(){throw Object.assign(new Error('INVALID_REQUEST'),{code:'INVALID_REQUEST'})}
async function input(req){
 if(req.headers['content-type']?.split(';')[0].trim().toLowerCase()!=='application/json'){bad()}
 const chunks=[];
 let bytes=0;
 for await(const chunk of req){
  bytes+=chunk.length;
  if(bytes>262144){bad()}
  chunks.push(chunk);
 }
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{bad()}
}
function stageId(value){
 if(typeof value?.requestId!=='string'||!uuid.test(value.requestId)||Object.keys(value).length!==1){bad()}
 return value.requestId;
}
function firstSave(value){
 if(!matchesUnifiedFixtureShape('UnifiedTripSaveProposed',value)||value.tripId!==null||value.baseRevision!==null){bad()}
 return value;
}
function lookup(session,path){
 if(path===root+'/trips'){return session.list()}
 const parts=path.split('/');
 if(parts.length!==4||'/'+parts[1]!==root||!['requests','trips'].includes(parts[2])){return null}
 if(!uuid.test(parts[3])){bad()}
 return parts[2]==='requests'?session.recover(parts[3]):session.read(parts[3]);
}
async function dispatch(req,scope,session){
 scope.assertLive();
 const path=req.url;
 if(req.method==='GET'){
  // App.js probes the connection and AppShell requires the native list.
  // This isolated host keeps dated destinations on their own read path.
  if(path==='/trips'){return []}
  if(path==='/me/trips'){return {trips:[]}}
  return lookup(session(),path);
 }
 if(req.method!=='POST'||![root+'/requests',root+'/save'].includes(path)){return null}
 const body=await input(req);
 scope.assertLive();
 return path===root+'/requests'?session().stage(stageId(body)):session().saveFirst(firstSave(body));
}
function send(res,status,value){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(value));
}
export function createDatedDeviceSession({scope,clock=Date.now,restartProof}){
 const backgroundProof=restartProof!==undefined;
 const db=backgroundProof?openBackgroundProofDatabase(restartProof.directory,restartProof):createUnifiedFixtureDatabase();
 // Create only inside an authenticated request. The host resolves scope
 // through AsyncLocalStorage afresh, even when the session already exists.
 let active;
 function session(){
  active??=createDatedFixtureSession(db,{scope,clock,referenceFixtures:true,backgroundProof});
  return active;
 }
 async function handler(req,res){
  try{
   const value=await dispatch(req,scope,session);
   scope.assertLive();
   if(value===null){send(res,404,{error:'NOT_FOUND'});return}
   send(res,200,value);
  }catch(error){
   const code=scope.authorized()===true?error?.code:'SESSION_NOT_LIVE';
   const [status,message]=errors.get(code)??[503,'FIXTURE_UNAVAILABLE'];
   send(res,status,{error:message});
  }
 }
 return {handler,close:()=>db.close()};
}
