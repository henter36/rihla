// A diagnostic failure does not authorize dropping source verification or
// replaying a provider request. Never retain the exception message or payload.
export const TRACE_UNAVAILABLE='CANDIDATE_TRACE_INVALID';
export const AUDIT_UNAVAILABLE='INITIAL_CANDIDATE_AUDIT_INVALID';
export function diagnosticUnavailable(code){
 return {status:'diagnostic_unavailable',code};
}
export function traceUnavailableFields(){
 return {candidateTraceDiagnostic:diagnosticUnavailable(TRACE_UNAVAILABLE)};
}
