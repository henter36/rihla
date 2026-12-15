// T1 offline transport adapter: the existing provider request owns accounting.
// No HTTP route, live dispatch, coordinator or storage integration in this slice.
import {requestReferencePlanFixture,requestReferencePlanPilot} from './providers.mjs';
import {referencePlanTaskDefinition} from './reference-plan-task-definition.mjs';
import {partialReferenceTaskDefinition} from './reference-partial-task-definition.mjs';

export async function runReferencePlanFixture(input,options={}){
 const {instructions,format,task,strategy,version,fingerprint}=referencePlanTaskDefinition();
 const raw=await requestReferencePlanFixture(input,{...options,instructions,format});
 // Raw response is not an accepted itinerary or a verified source.
 return {identity:{task,strategy,version,fingerprint},raw};
}

export async function runReferencePlanPilot(input,options={}){
 const {instructions,format,task,strategy,version,fingerprint}=referencePlanTaskDefinition();
 const raw=await requestReferencePlanPilot(input,{...options,instructions,format});
 return {identity:{task,strategy,version,fingerprint},raw};
}

// Separate opt-in synthetic transport. No real credentials, no automatic
// model selection and no fallback to the live transport or the v1 task.
export async function runPartialReferencePlanFixture(input,{fetcher,tripDays}={}){
 const {instructions,format,task,strategy,version,fingerprint}=partialReferenceTaskDefinition();
 const raw=await requestReferencePlanFixture(input,{fetcher,tripDays,instructions,format,
  env:{OPENAI_API_KEY:'synthetic-not-a-provider-key',RIHLA_PLAN_MODEL:'synthetic-reference-partial'}});
 return {identity:{task,strategy,version,fingerprint},raw};
}
