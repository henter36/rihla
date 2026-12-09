// Internal operating limits, not a provider quota or a financial cap.
export const DEFAULT_SOURCE_REQUESTS=12;
export const MAX_SOURCE_REQUESTS=36;
export function validateSourceBudget(value=DEFAULT_SOURCE_REQUESTS){
 if(!Number.isSafeInteger(value)||value<DEFAULT_SOURCE_REQUESTS||value>MAX_SOURCE_REQUESTS){
  throw Object.assign(new Error('INVALID_SOURCE_BUDGET'),{code:'INVALID_SOURCE_BUDGET'});
 }
 return value;
}
export function sourceBudgetForTrip(input,{expanded=false,sourceRequests}={}){
 if(sourceRequests!==undefined)return validateSourceBudget(sourceRequests);
 if(!expanded)return DEFAULT_SOURCE_REQUESTS;
 const duration=(Date.parse(input?.endDate)-Date.parse(input?.startDate))/86400000+1;
 if(!Number.isSafeInteger(duration)||duration<1)throw new Error('INVALID_SOURCE_BUDGET_DATES');
 return duration>7?MAX_SOURCE_REQUESTS:24;
}

const INSPECTION_PASS_MS=60000;
// Three existing passes can consume up to three minutes of active inspection.
// Do not charge model latency, idle time or an interrupted stage as a new pass.
const INSPECTION_TOTAL_MS=3*INSPECTION_PASS_MS;
const INSPECTION_STAGES=['inspect_primary','inspect_supplement','inspect_critical'];
export function inspectionDeadlineMs(sourceBudget,stages,name){
 validateSourceBudget(sourceBudget);
 const used=INSPECTION_STAGES.filter(key=>key!==name).reduce((sum,key)=>{
  const step=stages[key];
  if(step?.status!=='completed')return sum;
  if(!Number.isSafeInteger(step.startedAt)||!Number.isSafeInteger(step.completedAt)||step.completedAt<step.startedAt)return INSPECTION_TOTAL_MS;
  return sum+step.completedAt-step.startedAt;
 },0);
 const remaining=Math.max(0,INSPECTION_TOTAL_MS-used);
 // Preserve the legacy per-pass behavior. In the expanded profile, targeted
 // reads may use the unused allowance of earlier inspection passes.
 if(sourceBudget>DEFAULT_SOURCE_REQUESTS&&name==='inspect_critical')return remaining;
 return Math.min(INSPECTION_PASS_MS,remaining);
}
