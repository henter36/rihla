// Diagnostic of the initial revision, never a current schedule or approval.
// Invalid measurement is not grounds to repeat provider work or lose a draft.
const unavailable=()=>({status:'diagnostic_unavailable',code:'MODEL_TIMING_AUDIT_INVALID'});
export function retainModelTimingAudit(value){
 if(value?.status==='diagnostic_unavailable')return unavailable();
 if(!value||value.revision!==1||typeof value.adopted!=='boolean')return unavailable();
 const {retained,considered,baselineMatched,finalMatched}=value;
 if(![retained,considered,baselineMatched,finalMatched].every(n=>Number.isSafeInteger(n)&&n>=0))return unavailable();
 if(considered>retained||baselineMatched>considered||finalMatched>considered||finalMatched<baselineMatched||value.adopted!==(finalMatched>baselineMatched))return unavailable();
 return {revision:1,retained,considered,baselineMatched,finalMatched,adopted:value.adopted};
}
