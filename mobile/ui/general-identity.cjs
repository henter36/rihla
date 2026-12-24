// A duplicate claim can resolve to a different, already receipted request
// owned by this session. Compare the model body, not the per-session IDs.
function canonical(state,fingerprint){
 const b=state?.binding;
 return state?.mode==='operator'&&state.locked===true&&Boolean(state.receipt?.receiptId)&&
  ['unknown_outcome','completed'].includes(state.status)&&
  !!fingerprint&&state.requestFingerprint===fingerprint&&b?.requestFingerprint===fingerprint&&
  b.requestId===state.requestId&&b.runId===state.runId;
}
function resumable(state){
 return state?.recoveryOnly!==true&&state?.status==='preview_locked'&&state.locked===true&&state.receipt===null&&
  !!state.binding&&state.binding.requestId===state.requestId&&state.binding.runId===state.runId;
}
module.exports={canonical,resumable};
