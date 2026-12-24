// Node only. A trusted operator supplies a single owner-scoped session, never
// a provider key, client-supplied URL, budget or browser-selected adapter.
import {isDeepStrictEqual} from 'node:util';

function requireState(ok){
 if(!ok)throw Object.assign(new Error('Operator session mismatch'),{status:409});
}
export const operatorSession=session=>bindSession(session,'operator');
export const rehearsalSession=client=>bindSession({
 id:client.id,trips:client.trips,recover:client.recover,result:client.result,close:client.close,executions:client.executions,
 preview:input=>client.post('/rehearsal/preview',{input}),
 finalize:(input,binding)=>client.post('/rehearsal/finalize',{input,binding}),
 run:(requestId,binding)=>client.post('/rehearsal/run',{requestId,binding})
},'rehearsal');
async function bindSession(session,mode){
 const {id}=session;
 requireState(typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id));
 const first=await session.recover();
 requireState(first.mode===mode&&first.requestId===id&&first.runId&&first.runId!==id);
 function checked(state){
  requireState(state.mode===mode&&state.requestId===id&&state.runId===first.runId);
  return state;
 }
 const recover=async()=>checked(await session.recover());
 let proposal,locked,attempted=false;
 async function preview(input){
  requireState(input?.requestId===id&&!attempted);
  const state=checked(await session.preview(input));
  proposal=state.status==='preview'&&state.locked===false&&state.binding?{input,binding:state.binding}:null;
  return state;
 }
 async function finalize(body){
  requireState(proposal&&!attempted&&isDeepStrictEqual(proposal,body));
  const state=checked(await session.finalize(body.input,body.binding));
  if(state.status==='preview_locked'&&state.locked&&isDeepStrictEqual(state.binding,body.binding))locked=proposal;
  proposal=null;
  return state;
 }
 async function run(body){
  requireState(locked&&isDeepStrictEqual(body,{requestId:id,binding:locked.binding}));
  if(attempted)return recover();
  // No retry on timeout. The operator owns durable claim and budget enforcement.
  attempted=true;
  const current=await recover();
  if(current.status!=='preview_locked')return current;
  requireState(current.locked&&isDeepStrictEqual(current.binding,locked.binding));
  return checked(await session.run(id,locked.binding));
 }
 async function result(){
  const state=await recover();
  requireState(state.status==='completed');
  const value=await session.result();
  requireState(value.context?.input?.requestId===id);
  return value;
 }
 return {id,path:'/general/sessions/'+id,recover,preview,finalize,run,result,trips:session.trips,
  close:()=>session.close(),mode,executions:session.executions};
}
