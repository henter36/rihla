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
