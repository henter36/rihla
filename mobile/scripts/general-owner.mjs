// The trusted Node launcher owns access, owner identity and lifetime. Never
// allocate another session when an explicitly requested recovery fails.
export async function ownerSession(access,owner,requestId){
 const api=access.forOwner(owner);
 const state=requestId===undefined?await api.createSession():await api.recover(requestId);
 const id=state.requestId;
 if(state.mode!=='operator'||!id||(requestId!==undefined&&id!==requestId))throw new Error('Owner request mismatch');
 return {
  id,
  recover:()=>api.recover(id),
  preview:input=>api.preview(input),
  finalize:(input,binding)=>api.finalize(input,binding),
  run:(key,binding)=>{
   if(key!==id)throw new Error('Owner request mismatch');
   return api.run(id,binding);
  },
  result:()=>api.result(id),
  trips:{
   list:()=>api.trips.list(),
   detail:key=>api.trips.get(key),
   save:binding=>api.trips.save(id,binding),
   preview:command=>api.trips.previewEdit(command),
   approve:(command,fingerprint)=>api.trips.approveEdit(command,fingerprint)
  },
  // Access can serve multiple windows. Only its creator may close it.
  close:()=>undefined
 };
}
