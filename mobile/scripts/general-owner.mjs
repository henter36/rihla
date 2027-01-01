// The trusted Node launcher owns access, owner identity and lifetime. Never
// allocate another session when an explicitly requested recovery fails.
import {canonical} from '../ui/general-identity.cjs';
import {isDeepStrictEqual} from 'node:util';
async function verifyAlias(api,state){
 if(!canonical(state,state.requestFingerprint))throw new Error('Unconfirmed duplicate');
 const original=await api.recover(state.requestId);
 if(!isDeepStrictEqual(original.binding,state.binding)||original.receipt?.receiptId!==state.receipt.receiptId)throw new Error('Owner request mismatch');
}
// The operator lists only this owner's records, newest first. Reuse just the
// explicit origin, never another trip's response or its inferred start point.
function previousOrigin(api){
 try{
  const [trip]=api.trips.list();
  if(!trip?.requestId)return null;
  const input=api.result(trip.requestId).context?.input;
  if(input!=null&&input.requestId===trip.requestId&&typeof input.origin==='string')return input.origin;
 }catch{/* An unavailable prior trip cannot block a new request. */}
 return null;
}
// Pre-944 operators only expose list(). Never retry a failed scoped read
// through that broader API, even if the selected archive is unavailable.
export function tripsForRequest(trips,requestId){
 if(typeof trips.listForRequest==='function')return trips.listForRequest(requestId);
 return trips.list().filter(trip=>trip.requestId===requestId);
}
function sourceReader(api){
 const reader=typeof api.readSavedForSource==='function'?api:api.dateConversion;
 if(typeof reader?.readSavedForSource!=='function')return {};
 return {readSavedForSource:(source,key,revision)=>reader.readSavedForSource(source,key,revision)};
}
export async function ownerSession(access,owner,requestId,answerEntry=false,recoveryOnly=false){
 const api=access.forOwner(owner);
 const state=requestId===undefined?await api.createSession():await api.recover(requestId);
 const id=state.requestId;
 if(state.mode!=='operator'||!id)throw new Error('Owner request mismatch');
 if(requestId!==undefined&&id!==requestId)await verifyAlias(api,state);
 // Re-read at dispatch too: another window may convert during preview.
 function writable(){
  if(recoveryOnly&&state.taskIdentity?.strategy==='traveler_answer'){
   const rows=tripsForRequest(api.trips,id);
   if(rows.some(row=>row.requestId!==id))throw Object.assign(new Error('Read-only recovery'),{status:403});
  }
  return api.trips;
 }
 return {
  ...sourceReader(api),
  ...(answerEntry&&api.dateConversion?.readSavedForSource?{dates:api.dateConversion}:{}),
  id,previousOrigin:answerEntry&&!state.locked?previousOrigin(api):null,
  recover:()=>api.recover(id),
  preview:input=>api.preview(input),
  finalize:(input,binding)=>api.finalize(input,binding),
  run:(key,binding)=>{
   if(key!==id)throw new Error('Owner request mismatch');
   return api.run(id,binding);
  },
  result:(key=id)=>api.result(key),
  trips:{
   list:(activeId=id)=>tripsForRequest(api.trips,activeId),
   detail:key=>api.trips.get(key),
   save:(binding,...intent)=>writable().save(binding.requestId??id,binding,...intent),
   preview:command=>writable().previewEdit(command),
   approve:(command,fingerprint)=>writable().approveEdit(command,fingerprint)
  },
  // Access can serve multiple windows. Only its creator may close it.
  close:()=>undefined
 };
}
