// Test-only loopback bridge for the #606 draft. No app registration, real identity or provider.
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {flexibleFixtureAttemptAccess} from '../server/flexible-plan-attempt-fixture.mjs';
import {dayEditFixture} from '../server/unified-day-edit-fixture.mjs';
import {createUnifiedFixtureHttp} from '../server/unified-fixture-http.mjs';
import {setup,prefix,madridSevillaScenario} from './unified-http-setup.mjs';

const preview=prefix+'/day-edits/preview';
const decision=prefix+'/day-edits/decision';
function send(res,status,value){
 res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
 res.end(JSON.stringify(value));
}
function failure(res,code){
 if(code==='DAY_EDIT_INVALID')return send(res,400,{error:'INVALID_REQUEST'});
 if(code==='DAY_EDIT_DENIED')return send(res,403,{error:'CONTEXT_NOT_AUTHORIZED'});
 if(['DAY_EDIT_STALE','DAY_EDIT_EXPIRED','DAY_EDIT_NOT_READY'].includes(code)){
  return send(res,409,{error:'REQUEST_CONFLICT'});
 }
 return send(res,503,{error:'FIXTURE_UNAVAILABLE'});
}
async function read(req){
 const chunks=[];
 let size=0;
 for await(const chunk of req){
  size+=chunk.length;
  // Same synthetic body ceiling as the existing five-operation host.
  if(size>262144)throw new RangeError();
  chunks.push(chunk);
 }
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function simulate({day,change}){
 if(change.kind!=='replace'||change.reason!=='rain')return null;
 const visit=day.visits.find(v=>v.id===change.visitId);
 const id='indoor-'+visit.id;
 for(const leg of day.legs){
  if(leg.fromId===visit.id)leg.fromId=id;
  if(leg.toId===visit.id)leg.toId=id;
 }
 visit.id=id;
 visit.title='معرض تجريبي في مدريد';
 visit.place.name=visit.title;
 return day;
}
async function dispatch(req,res,edit,scope,onDecision){
 if(req.method!=='POST')return send(res,404,{error:'NOT_FOUND'});
 let body;
 try{body=await read(req)}catch{return send(res,400,{error:'INVALID_REQUEST'})}
 if(!scope.authorized())return send(res,401,{error:'SESSION_NOT_LIVE'});
 try{
  const result=req.url===preview?await edit.propose(body):edit.decide(body);
  if(req.url===decision)await onDecision?.();
  if(!scope.authorized())return send(res,401,{error:'SESSION_NOT_LIVE'});
  return send(res,200,result);
 }catch(error){return failure(res,error?.code)}
}
// Only the disk experiment buffers a local JSON response until the copy commits.
function afterCommit(response,retain){
 let status,headers;
 return {
  writeHead(code,values){status=code;headers=values},
  end(body){
   if(status===200){
    try{retain()}catch{return failure(response)}
   }
   response.writeHead(status,headers);
   response.end(body);
  }
 };
}
export async function webLab(t,{onReady,beforeModel,onDecision,disk,elapsed=0}={}){
 const scenario=madridSevillaScenario();
 const f=await setup(t,scenario);
 const initial=f.config.clock();
 f.config.clock=()=>initial+elapsed;
 const {db,scope,clock}=f.config;
 const ownerId='fixture-A',token=randomUUID();
 const original=createUnifiedFixtureHttp({...f.config,ownerId});
 let edits=0;
 const edit=dayEditFixture(db,{ownerId,clock,
  authorize:({trip})=>scope.authorized()&&f.config.readAuthorizedContext(trip.requestId)!==null,
  protectedContext:()=>JSON.stringify(f.trusted),
  syntheticModel:async task=>{edits++;await beforeModel?.();return simulate(task)}});
 const attempts=flexibleFixtureAttemptAccess(db,{...f.config,ownerId});
 const openRequests=db.prepare("SELECT id FROM owned_attempts WHERE owner_id=? AND status IN ('started','draft_ready','blocked')");
 function resume(res){
  try{
   const drafts=[];
   for(const {id} of openRequests.all(ownerId)){
    const trusted=f.config.readAuthorizedContext(id);
    if(trusted?.request?.requestId!==id)return send(res,403,{error:'CONTEXT_NOT_AUTHORIZED'});
    const result=attempts.recover(trusted.request);
    if(result&&result.status!=='unavailable'){
     drafts.push({requestId:id,status:result.status,tripId:result.tripId??null,outcome:result.outcome??null});
    }
   }
   return send(res,200,{drafts,edits:edit.resume()});
  }catch(error){return failure(res,error?.code)}
 }
 onReady?.(db);
 const server=createServer((req,res)=>{
  if(!scope.authorized()||req.headers.authorization!=='Bearer '+token){
   return send(res,401,{error:'SESSION_NOT_LIVE'});
  }
  if(disk?.failed())return failure(res);
  if(req.method==='GET'&&req.url==='/lab/resume')return resume(res);
  const output=disk&&req.method==='POST'?afterCommit(res,disk.retain):res;
  if(req.url===preview||req.url===decision)return dispatch(req,output,edit,scope,onDecision);
  return original(req,output);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 return {base:'http://127.0.0.1:'+server.address().port,token,request:scenario.request,
  counts:()=>[f.calls(),edits],logout:f.logout,deny:f.deny};
}
