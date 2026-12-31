// Node only. A trusted operator supplies a single owner-scoped session, never
// a provider key, client-supplied URL, budget or browser-selected adapter.
import {canonical,resumable} from '../ui/general-identity.cjs';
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
 let active=first,proposal,inFlight;
 function checked(state){
  requireState(state.mode===mode);
  if(state.requestId!==active.requestId){
   requireState(resumable(active)&&canonical(state,active.requestFingerprint));
  }else requireState(state.runId===active.runId);
  if(state.locked)active=state;
  return state;
 }
 const recover=async()=>checked(await session.recover());
 async function preview(input){
  requireState(input?.requestId===id&&!active.locked);
  const state=checked(await session.preview(input));
  proposal=state.status==='preview'&&state.locked===false&&state.binding?{input,binding:state.binding}:null;
  return state;
 }
 async function finalize(body){
  requireState(proposal&&!active.locked&&isDeepStrictEqual(proposal,body));
  const state=checked(await session.finalize(body.input,body.binding));
  if(state.locked)requireState(isDeepStrictEqual(state.binding,body.binding));
  proposal=null;
  return state;
 }
 async function run(body){
  const current=await recover();
  requireState(isDeepStrictEqual(body,{requestId:current.requestId,binding:current.binding}));
  if(!resumable(current))return current;
  // An unsuccessful read above cannot consume an attempt. The durable
  // operator claim serializes other processes and resolves duplicate bodies.
  if(!inFlight)inFlight=Promise.resolve().then(()=>session.run(id,current.binding)).then(checked)
   .finally(()=>{inFlight=null});
  return inFlight;
 }
 async function result(){
  const state=await recover();
  requireState(state.status==='completed');
  const value=await session.result(state.requestId);
  requireState(value.context?.input?.requestId===state.requestId);
  return value;
 }
 // Bind reads to the current canonical session, never to a browser-supplied request ID.
 const readSaved=session.readSavedForSource?function(key,revision){
  return session.readSavedForSource(active.requestId,key,revision);
 }:null;
 return {get readSaved(){
  return active.status==='completed'&&active.taskIdentity?.strategy==='traveler_answer'?readSaved:null;
 },previousOrigin:session.previousOrigin,get id(){return active.requestId},path:'/general/sessions/'+id,recover,preview,finalize,run,result,trips:session.trips,
  close:()=>session.close(),mode,executions:session.executions};
}
