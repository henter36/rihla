// Loopback synthetic host adapter. Authentication and owner scope are
// established by the host, never by a request field.
import {readGenerationStatus} from './generation-job-status.mjs';
const JOBS='/itineraries/jobs',uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const conflict=new Set(['GENERATION_REQUEST_ID_REUSED','GENERATION_ATTEMPT_ALREADY_RECORDED']);
const unavailable=new Set(['GENERATION_LEDGER_CAPACITY','GENERATION_LEDGER_CONFLICT','GENERATION_CLOCK_INVALID']);
export function generationJobPath(path){
 return path===JOBS||path.startsWith(JOBS+'/');
}
const failure=(code,status)=>Object.assign(Error(code),{code,status});
async function readInput(req){
 const chunks=[];let bytes=0;
 for await(const chunk of req){
  bytes+=chunk.length;
  if(bytes>262144){throw failure('GENERATION_INPUT_INVALID',400)}
  chunks.push(chunk);
 }
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw failure('GENERATION_INPUT_INVALID',400)}
}
function send(res,scope,status,data){
 if(!scope.authorized()){status=401;data={error:'SESSION_NOT_LIVE'}}
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(data));
}
function statusFor(store,id,isRunning,isRecoveryQueued){
 const status=readGenerationStatus(store,id);
 if(status?.status==='unknown_outcome'&&isRunning(id)&&store.readGenerationJob(id)?.status==='started')return {requestId:id,status:'running'};
 if(status?.status==='unknown_outcome'&&store.readGenerationJob(id)?.status==='started'&&isRecoveryQueued(id)){return {requestId:id,status:'queued'}}
 return status;
}
function jobError(e,scope){
 if(!scope.authorized())return [401,'SESSION_NOT_LIVE'];
 if(conflict.has(e?.code))return [409,e.code];
 if(e?.status===400)return [400,'GENERATION_INPUT_INVALID'];
 const code=e?.code??'';
 const invalid=/^GENERATION_.*INVALID$/.test(code)&&!unavailable.has(code);
 if(invalid||['GENERATION_APPOINTMENT_CONFLICT','INVALID_ACTIVITY_PREFERENCES','INVALID_TIME_ZONE','LOCAL_TIME_INVALID','AMBIGUOUS_LOCAL_TIME','NONEXISTENT_LOCAL_TIME'].includes(code))return [400,'GENERATION_INPUT_INVALID'];
 return [503,'GENERATION_UNAVAILABLE'];
}
async function accept(req,res,{scope,store,isRunning,isRecoveryQueued}){
 const raw=await readInput(req);
 scope.assertLive();store.acceptGenerationQueue(raw);
 const status=statusFor(store,raw.requestId,isRunning,isRecoveryQueued);
 return send(res,scope,['queued','running'].includes(status.status)?202:200,status);
}
function read(res,{path,scope,store,isRunning,isRecoveryQueued}){
 const id=path.slice(JOBS.length+1);
 if(!path.startsWith(JOBS+'/')||!uuid.test(id))return send(res,scope,404,{error:'NOT_FOUND'});
 const status=statusFor(store,id,isRunning,isRecoveryQueued);
 return send(res,scope,status?200:404,status??{error:'NOT_FOUND'});
}
export async function handleGenerationJobHttp(req,res,{path,scope,store,isRunning=()=>false,isRecoveryQueued=()=>false}){
 try{
  scope.assertLive();
  const context={path,scope,store,isRunning,isRecoveryQueued};
  if(req.method==='POST'&&path===JOBS)return await accept(req,res,context);
  if(req.method==='GET')return read(res,context);
  return send(res,scope,404,{error:'NOT_FOUND'});
 }catch(e){
  const [status,error]=jobError(e,scope);
  return send(res,scope,status,{error});
 }
}
