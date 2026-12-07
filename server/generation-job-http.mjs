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
function statusFor(store,id,isRunning){
 const status=readGenerationStatus(store,id);
 if(status?.status==='unknown_outcome'&&isRunning(id)&&store.readGenerationJob(id)?.status==='started')return {requestId:id,status:'running'};
 return status;
}
export async function handleGenerationJobHttp(req,res,{path,scope,store,isRunning=()=>false}){
 try{
  scope.assertLive();
  if(req.method==='POST'&&path===JOBS){
   const raw=await readInput(req);
   scope.assertLive();store.acceptGenerationQueue(raw);
   const status=statusFor(store,raw.requestId,isRunning);
   return send(res,scope,['queued','running'].includes(status.status)?202:200,status);
  }
  const id=path.slice(JOBS.length+1);
  if(req.method==='GET'&&uuid.test(id)&&path.startsWith(JOBS+'/')){
   const status=statusFor(store,id,isRunning);
   return send(res,scope,status?200:404,status??{error:'NOT_FOUND'});
  }
  return send(res,scope,404,{error:'NOT_FOUND'});
 }catch(e){
  if(!scope.authorized())return send(res,scope,401,{error:'SESSION_NOT_LIVE'});
  if(conflict.has(e?.code))return send(res,scope,409,{error:e.code});
  if(e?.status===400||(/^GENERATION_.*INVALID$/.test(e?.code??'')&&!unavailable.has(e.code))||e?.code==='GENERATION_APPOINTMENT_CONFLICT')return send(res,scope,400,{error:'GENERATION_INPUT_INVALID'});
  return send(res,scope,503,{error:'GENERATION_UNAVAILABLE'});
 }
}
