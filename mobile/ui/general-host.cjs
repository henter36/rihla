// The browser cannot select an operator, account, model or budget.
const {editApi}=require('./visit-readback.cjs');
const {sameJson}=require('./program-refresh.cjs');
function validate(state,session){
 const offline=state?.mode==='rehearsal'&&state.networkExecuted===false&&state.dispatchApproved===false;
 const operator=process.env.EXPO_PUBLIC_RIHLA_APP_MODE==='traveler-general'&&state?.mode==='operator';
 if((!offline&&!operator)||!state.requestId||!state.runId||state.requestId===state.runId)throw new Error('Unexpected session');
 if(session&&(state.mode!==session.mode||state.requestId!==session.requestId||state.runId!==session.runId))throw new Error('Session changed');
 return state;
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
  throw Object.assign(new Error('Rehearsal unavailable'),{status:response.status});
 }
 const get=path=>call('GET',path),post=(path,body)=>call('POST',path,body);
 const session=validate(await post('/general/sessions',{}));
 const {requestId,runId}=session;
 const checked=async promise=>validate(await promise,session);
 async function run(input,binding){
  const locked=await checked(post('/general/finalize',{input,binding}));
  if(!locked.locked||!sameJson(binding,locked.binding))throw new Error('Binding changed');
  return resume(locked);
 }
 async function resume(state){
  if(state.status!=='preview_locked')return state;
  return checked(post('/general/run',{requestId,binding:state.binding}));
 }
 async function saved(draft){
  const {trips}=await get('/me/trips');
  const matches=trips.filter(t=>t.requestId===requestId);
  if(matches.length!==1||draft.requestId!==requestId)return null;
  const [match]=matches;
  if(!match.id||match.revision!==draft.trip.revision+1)return null;
  const model=await get('/trips/'+encodeURIComponent(match.id)+'/model');
  if(model.requestId!==requestId||model.id!==match.id||model.revision!==match.revision||!sameJson(model.journey,draft.journey))return null;
  return {id:match.id,revision:model.revision};
 }
 const generalPreview={label:session.mode==='operator'?'تخطيط الرحلة · لا حجز تلقائي':'تجربة مجانية · برنامج اصطناعي',
  notice:session.mode==='operator'?'سنرسل تفاصيل الرحلة لإعداد اقتراحك. لن نُجري أي حجز.':'برنامج تجريبي دون حجز أو دفع. يمكنك تعديل التفاصيل قبل الاقتراح.',recoverSave:saved,requestId,runId,locked:session.locked,
  preview:input=>checked(post('/general/preview',{input})),run,
  recover:()=>checked(get('/general/sessions/'+encodeURIComponent(requestId))),
  read:()=>get('/itineraries/'+requestId)};
 const hasTrip=session.locked&&(await get('/me/trips')).trips.length>0;
 return {get,post,generalPreview,generalSaved:hasTrip,visitEdit:editApi(call)};
}
module.exports={openGeneralWebSource};
