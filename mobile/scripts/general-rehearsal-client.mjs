// One private account and one request per launch. The bearer stays on loopback.
// Reopen the same ledger with a fixture only after the server locks the form.
import {isDeepStrictEqual} from 'node:util';
import {createGeneralRehearsalWebServer} from '../../server/reference-general-rehearsal-web.mjs';
import {syntheticProgram} from './general-synthetic-program.mjs';

const refused=(status=409)=>Object.assign(new Error('Rehearsal unavailable'),{status});
async function connect(directory,owner,fixtures,reopen){
 const host=createGeneralRehearsalWebServer({directory,testOnly:true,owners:[owner],model:'synthetic-only',
  syntheticResponses:fixtures,reopen});
 const base=await host.listen();
 async function request(path,body){
  const r=await fetch(base+path,{method:body?'POST':'GET',redirect:'error',headers:{
   Authorization:'Bearer '+host.accounts[0].token,'Content-Type':'application/json'},
   body:body?JSON.stringify(body):undefined});
  if(!r.ok)throw refused(r.status);
  return r.json();
 }
 return {request,close:()=>host.close()};
}
export async function openRehearsal(directory,owner){
 let client=await connect(directory,owner,{},false);
 const session=await client.request('/rehearsal/sessions',{});
 const id=session.requestId;
 if(!/^[a-f0-9-]{36}$/.test(id))throw refused();
 const path='/rehearsal/sessions/'+encodeURIComponent(id);
 const recover=()=>client.request(path);
 let latest,program,executions=0,tail=Promise.resolve();
 async function bind(prepared,locked){
  prepared.raw={status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(prepared.claims)}]}]};
  const next=await connect(directory,owner,{[locked.requestFingerprint]:prepared.raw},true);
  await client.close();
  client=next;
  program=prepared;
 }
 async function finalize(body){
  // Reject unusable test data before locking, without creating a receipt.
  if(!latest||!isDeepStrictEqual(latest,body))throw refused();
  const prepared=program??syntheticProgram(body.input);
  const locked=await client.request('/rehearsal/finalize',body);
  if(locked.status==='preview_locked'&&!program)await bind(prepared,locked);
  return locked;
 }
 async function dispatch(route,body){
  if(route==='/rehearsal/sessions'&&isDeepStrictEqual(body,{}))return recover();
  if(route==='/rehearsal/preview'&&body.input?.requestId===id){
   const reply=await client.request('/rehearsal/preview',body);
   latest=reply.status==='preview'?{input:body.input,binding:reply.binding}:null;
   return reply;
  }
  if(route==='/rehearsal/finalize'&&body.input?.requestId===id)return finalize(body);
  if(route!=='/rehearsal/run'||body.requestId!==id||!program)throw refused();
  const before=await recover();
  const state=await client.request('/rehearsal/run',body);
  if(before.status==='preview_locked'&&state.status==='completed')executions++;
  return state;
 }
 function post(route,body){
  const action=tail.then(()=>dispatch(route,body));
  tail=action.catch(()=>undefined);
  return action;
 }
 async function result(){
  const state=await recover();
  if(state.status!=='completed'||state.result?.origin!=='injected_rehearsal'||
   !program||!isDeepStrictEqual(state.result.response,program.raw)||!['conditional','review_needed'].includes(state.review?.status))throw refused();
  return {claims:JSON.parse(state.result.response.output[0].content[0].text),context:program.context,review:state.review};
 }
 const trips={
  list:()=>client.request('/rehearsal/trips'),
  async detail(key){
   const items=await client.request('/rehearsal/trips');
   const match=items.find(item=>item.id===key&&item.requestId===id);
   if(!match)throw refused(404);
   return client.request('/rehearsal/trips/'+encodeURIComponent(match.id));
  },
  save:(binding,intent,baseRevision)=>client.request('/rehearsal/trips',{requestId:id,binding,intent,baseRevision}),
  preview:command=>client.request('/rehearsal/trips/edit-preview',command),
  approve:(command,previewFingerprint)=>client.request('/rehearsal/trips/edit-approve',{command,previewFingerprint})
 };
 return {id,path,post,recover,result,trips,executions:()=>executions,close:()=>client.close()};
}
