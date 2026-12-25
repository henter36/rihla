// Private loopback test host. No production router, user registration, public
// login, provider credentials, network transport or approval of paid execution.
// The trusted test harness provisions its own account IDs and binds fixtures
// to exact server-built request fingerprints. Tokens never originate in JSON.
import {createServer} from 'node:http';
import {openSessions} from './account-sessions.mjs';
import {openGeneralCalibrationRehearsalAccess} from './reference-general-rehearsal-access.mjs';
import {openGeneralOperatorAccess} from './reference-general-operator-access.mjs';
import {fail,uuid} from './reference-general-rehearsal-record.mjs';

const invalid=()=>fail('GENERAL_REHEARSAL_WEB_INPUT_INVALID');
const state=(status,data)=>({status,data});
const missing=()=>state(404,{error:'NOT_FOUND'});
function tokenFrom(req){
 const value=req.headers.authorization;
 if(typeof value!=='string'||req.headersDistinct.authorization?.length!==1||!/^Bearer [a-f0-9]{64}$/.test(value))return null;
 return value.slice(7);
}
function reply(res,{status,data}){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(data));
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
function exact(value,fields){
 return value!==null&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
}
function errorView(error){
 const code=error?.code;
 if(code==='SESSION_NOT_LIVE')return state(401,{error:code});
 if(['REHEARSAL_SESSION_NOT_FOUND','GENERAL_TRIP_NOT_FOUND','GENERAL_OPERATOR_NOT_FOUND'].includes(code))return missing();
 if(['GENERAL_REHEARSAL_WEB_INPUT_INVALID','GENERAL_CALIBRATION_INPUT_INVALID','REFERENCE_WHOLE_INPUT_INVALID'].includes(code))return state(400,{error:code});
 if(['GENERAL_CALIBRATION_INPUT_LOCKED','REHEARSAL_PREVIEW_STALE','REHEARSAL_LEDGER_CONFLICT','REHEARSAL_SYNTHETIC_FIXTURE_MISSING','GENERAL_TRIP_CONFLICT','GENERAL_TRIP_REVIEW_REQUIRED','REFERENCE_EDIT_STALE','REFERENCE_EDIT_PROTECTED','REFERENCE_EDIT_WINDOW_CONFLICT','REFERENCE_EDIT_INVALID','GENERAL_OPERATOR_CONFLICT','GENERAL_OPERATOR_APPROVAL_REQUIRED','GENERAL_OPERATOR_BUDGET_EXCEEDED'].includes(code))return state(409,{error:code});
 return state(503,{error:'GENERAL_REHEARSAL_WEB_UNAVAILABLE'});
}
function dispatchRead(path,api){
 if(path?.startsWith('/rehearsal/sessions/')&&path.endsWith('/result')&&api.result){
  const id=path.slice('/rehearsal/sessions/'.length,-'/result'.length);
  return uuid(id)?state(200,api.result(id)):missing();
 }
 if(path?.startsWith('/rehearsal/sessions/')){
  const id=path.slice('/rehearsal/sessions/'.length);
  return uuid(id)?state(200,api.recover(id)):missing();
 }
 if(path==='/rehearsal/trips')return state(200,api.trips.list());
 if(path?.startsWith('/rehearsal/trips/')){
  const id=path.slice('/rehearsal/trips/'.length);
  return uuid(id)?state(200,api.trips.get(id)):missing();
 }
 return missing();
}
function dispatchTripWrite(path,body,trips){
 if(path==='/rehearsal/trips'){
  if(exact(body,['requestId','binding']))return state(200,trips.save(body.requestId,body.binding));
  if(exact(body,['requestId','binding','intent'])&&body.intent==='draft')return state(200,trips.save(body.requestId,body.binding,'draft'));
  if(exact(body,['requestId','binding','intent','baseRevision'])&&body.intent==='approve'&&
   Number.isSafeInteger(body.baseRevision)&&body.baseRevision>=2)return state(200,trips.save(body.requestId,body.binding,'approve',body.baseRevision));
  throw invalid();
 }
 if(path==='/rehearsal/trips/edit-preview')return state(200,trips.previewEdit(body));
 if(!exact(body,['command','previewFingerprint']))throw invalid();
 return state(200,trips.approveEdit(body.command,body.previewFingerprint));
}
async function dispatchSessionWrite(path,body,api){
 if(path==='/rehearsal/preview'){
  if(!exact(body,['input']))throw invalid();
  return state(200,api.preview(body.input));
 }
 if(path==='/rehearsal/finalize'){
  if(!exact(body,['input','binding']))throw invalid();
  return state(200,api.finalize(body.input,body.binding));
 }
 if(!exact(body,['requestId','binding']))throw invalid();
 return state(200,await (api.run??api.rehearse)(body.requestId,body.binding));
}
async function dispatch(req,api,authorize,prefix){
 const raw=req.url;
 if(typeof raw!=='string'||!raw.startsWith(prefix+'/'))return missing();
 const path='/rehearsal'+raw.slice(prefix.length);
 if(req.method==='GET')return dispatchRead(path,api);
 if(req.method!=='POST')return missing();
 if(path==='/rehearsal/sessions')return state(201,api.createSession());
 if(!['/rehearsal/preview','/rehearsal/finalize','/rehearsal/run','/rehearsal/trips','/rehearsal/trips/edit-preview','/rehearsal/trips/edit-approve'].includes(path))return missing();
 const body=await readBody(req);authorize();
 return path.startsWith('/rehearsal/trips')?dispatchTripWrite(path,body,api.trips):dispatchSessionWrite(path,body,api);
}
function validateOwners(owners){
 if(!Array.isArray(owners)||!owners.length||new Set(owners).size!==owners.length)throw invalid();
}
export function createGeneralRehearsalWebServer({directory,testOnly=false,reopen=false,model,syntheticResponses,owners,clock=Date.now,sessionClock=Date.now}={}){
 validateOwners(owners);
 if(testOnly!==true||syntheticResponses===undefined)throw invalid();
 const access=openGeneralCalibrationRehearsalAccess(directory,{testOnly,reopen,model,syntheticResponses,clock});
 return privateWebHost(access,owners,sessionClock,'/rehearsal');
}
// Owner-authenticated loopback only. No production router registration.
export function createGeneralOperatorWebServer({directory,owners,sessionClock=Date.now,...options}={}){
 validateOwners(owners);
 const access=openGeneralOperatorAccess(directory,options);
 return privateWebHost(access,owners,sessionClock,'/general');
}
function privateWebHost(access,owners,sessionClock,prefix){
 let sessions,server,closed=false;
 try{
  sessions=openSessions(':memory:',{clock:sessionClock});
  const accounts=owners.map(id=>{sessions.provision(id);return Object.freeze({id,...sessions.issue(id)})});
  server=createServer(async(req,res)=>{
   try{
    if(closed||req.socket.remoteAddress!=='127.0.0.1')return reply(res,state(403,{error:'LOOPBACK_REQUIRED'}));
    const token=tokenFrom(req),owner=token===null?null:sessions.resolve(token)?.id;
    if(!owner)return reply(res,state(401,{error:'UNAUTHORIZED'}));
    const authorize=()=>{if(closed||sessions.resolve(token)?.id!==owner)throw fail('SESSION_NOT_LIVE')};
    const out=await dispatch(req,access.forOwner(owner),authorize,prefix);
    authorize();return reply(res,out);
   }catch(error){return reply(res,errorView(error))}
  });
  server.requestTimeout=120000;server.headersTimeout=15000;
  return Object.freeze({accounts,listen(port=0){
   if(closed||server.listening||!Number.isSafeInteger(port)||port<0||port>65535)throw invalid();
   return new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve('http://127.0.0.1:'+server.address().port)});
   });
  },async close(){
   if(closed)return;
   closed=true;
   if(server.listening)await new Promise(resolve=>server.close(resolve));
   sessions.close();access.close();
  }});
 }catch(error){sessions?.close();access.close();throw error}
}
