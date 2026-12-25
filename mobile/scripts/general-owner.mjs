// The trusted Node launcher owns access, owner identity and lifetime. Never
// allocate another session when an explicitly requested recovery fails.
import {canonical} from '../ui/general-identity.cjs';
import {isDeepStrictEqual} from 'node:util';
async function verifyAlias(api,state){
 if(!canonical(state,state.requestFingerprint))throw new Error('Unconfirmed duplicate');
 const original=await api.recover(state.requestId);
 if(!isDeepStrictEqual(original.binding,state.binding)||original.receipt?.receiptId!==state.receipt.receiptId)throw new Error('Owner request mismatch');
}
export async function ownerSession(access,owner,requestId){
 const api=access.forOwner(owner);
 const state=requestId===undefined?await api.createSession():await api.recover(requestId);
 const id=state.requestId;
 if(state.mode!=='operator'||!id)throw new Error('Owner request mismatch');
 if(requestId!==undefined&&id!==requestId)await verifyAlias(api,state);
 return {
  id,
  recover:()=>api.recover(id),
  preview:input=>api.preview(input),
  finalize:(input,binding)=>api.finalize(input,binding),
  run:(key,binding)=>{
   if(key!==id)throw new Error('Owner request mismatch');
   return api.run(id,binding);
  },
  result:(key=id)=>api.result(key),
  trips:{
   list:()=>api.trips.list(),
   detail:key=>api.trips.get(key),
   save:(binding,...intent)=>api.trips.save(binding.requestId??id,binding,...intent),
   preview:command=>api.trips.previewEdit(command),
   approve:(command,fingerprint)=>api.trips.approveEdit(command,fingerprint)
  },
  // Access can serve multiple windows. Only its creator may close it.
  close:()=>undefined
 };
}
