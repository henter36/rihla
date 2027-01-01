// The browser cannot select an operator, account, model or budget.
const {canonical,resumable}=require('./general-identity.cjs');
const {editApi}=require('./visit-readback.cjs');
const {sameJson}=require('./program-refresh.cjs');
function validate(state,session){
 const offline=state?.mode==='rehearsal'&&state.networkExecuted===false&&state.dispatchApproved===false;
 const operator=process.env.EXPO_PUBLIC_RIHLA_APP_MODE==='traveler-general'&&state?.mode==='operator';
 if((!offline&&!operator)||!state.requestId||!state.runId||state.requestId===state.runId)throw new Error('Unexpected session');
 if(session&&(state.mode!==session.mode||state.requestId!==session.requestId||state.runId!==session.runId))throw new Error('Session changed');
 return state;
}
const {travelConflicts}=require('./travel-conflicts.cjs');
const editReasons=new Set(['REFERENCE_EDIT_WINDOW_CONFLICT','REFERENCE_EDIT_PROTECTED','REFERENCE_EDIT_STALE','REFERENCE_EDIT_INVALID']);
async function rejection(response,path){
 const failure=Object.assign(new Error('Rehearsal unavailable'),{status:response.status});
 if(path==='/general/trips/edit-preview'&&response.status===409){
  try{
   const reply=await response.json();
   const reason=reply?.error;
   if(reason==='REFERENCE_EDIT_WINDOW_CONFLICT')failure.conflicts=travelConflicts(reply.conflicts);
   if(editReasons.has(reason))failure.editReason=reason;
  }catch{ /* A malformed rejection still has a known HTTP status. */ }
 }
 return failure;
}
async function openGeneralWebSource(host){
 const base=host.location.origin;
 if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(base))throw new Error('Loopback required');
 async function call(method,path,body){
  const url=new URL(path,base);
  if(url.origin!==base)throw new Error('Unexpected origin');
  const options={method,credentials:'same-origin',redirect:'error',cache:'no-store',
   headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)};
  let response;
  try{
   response=await host.fetch(url.href,options);
   if(response.ok)return await response.json();
  }catch(cause){
   // A broken connection or incomplete JSON can follow a committed approval.
   // Read the owner record before offering any further write.
   throw Object.assign(new Error('Incomplete rehearsal response',{cause}),{unverifiedReceipt:method==='POST'});
  }
  throw await rejection(response,path);
 }
 let recoveredOriginal=false;
 const post=(path,body)=>call('POST',path,body);
 async function get(path){
  const value=await call('GET',path);
  // A conversion cannot revert. A late response must not re-enable creation.
  if(path==='/me/trips'&&session.recoveryOnly===true&&session.travelerAnswer===true){
   recoveredOriginal ||= value.trips.some(trip=>trip.requestId===session.requestId&&trip.readOnly===true);
  }
  return value;
 }
 const session=validate(await post('/general/sessions',{}));
 let active=session;
 async function checked(promise){
  const state=await promise;
  if(state.requestId!==active.requestId&&resumable(active)&&canonical(state,active.requestFingerprint)){
   active=validate(state);
  }else active=validate(state,active);
  return active;
 }
 async function run(input,binding){
  const locked=await checked(post('/general/finalize',{input,binding}));
  if(!locked.locked||!sameJson(binding,locked.binding))throw new Error('Binding changed');
  return resume(locked);
 }
 async function resume(state){
  if(!resumable(state)||!sameJson(state.binding,active.binding))throw new Error('Not resumable');
  return checked(post('/general/run',{requestId:active.requestId,binding:state.binding}));
 }
 async function saved(draft){
  const {requestId}=active;
  const {trips}=await get('/me/trips');
  const matches=trips.filter(t=>t.requestId===requestId);
  if(matches.length!==1||draft.requestId!==requestId)return null;
  const [match]=matches;
  if(!match.id||match.revision!==draft.trip.revision+1)return null;
  const model=await get('/trips/'+encodeURIComponent(match.id)+'/model');
  if(model.requestId!==requestId||model.id!==match.id||model.revision!==match.revision||!sameJson(model.journey,draft.journey))return null;
  if(draft.decision&&model.decision?.stage!=='draft')return null;
  return {id:match.id,revision:model.revision};
 }
 const operator=session.mode==='operator'&&!session.testOnly;
 const generalPreview={label:operator?'تخطيط الرحلة · لا حجز تلقائي':'تجربة مجانية · برنامج اصطناعي',
  notice:operator?'سنرسل تفاصيل الرحلة لإعداد اقتراحك. لن نُجري أي حجز.':'برنامج تجريبي دون حجز أو دفع. يمكنك تعديل التفاصيل قبل الاقتراح.',recoverSave:saved,initial:session,resume,
  get requestId(){return active.requestId},get runId(){return active.runId},locked:session.locked||session.recoveryOnly,
  preview:input=>checked(post('/general/preview',{input})),run,
  recover:()=>checked(get('/general/sessions/'+encodeURIComponent(active.requestId))),
  read:()=>get('/itineraries/'+active.requestId)};
 const savedTrips=session.locked?(await get('/me/trips')).trips:[];
 const hasTrip=savedTrips.length>0;
 return {get,post,generalPreview,generalSaved:hasTrip,get recoveredOriginal(){return recoveredOriginal},visitEdit:editApi(call),
  get travelerAnswer(){return active.mode==='operator'&&active.locked&&active.status==='completed'&&active.travelerAnswer===true}};
}
module.exports={openGeneralWebSource};
