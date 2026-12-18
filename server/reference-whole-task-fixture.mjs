// Synthetic only. No route, durable draft, live model selection or real key.
import {isDeepStrictEqual} from 'node:util';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {referenceWholeTaskDefinition} from './reference-whole-task-definition.mjs';
import {requestReferencePlanFixture} from './providers.mjs';

export async function runWholeReferenceTaskFixture(input,{fetcher,readOwnedAppointments}={}){
 const context=referenceWholeInput(input);
 const {requestId,tripDays,modelInput,ownedAppointments}=context;
 if(typeof readOwnedAppointments!=='function'||!isDeepStrictEqual(ownedAppointments,await readOwnedAppointments(requestId))){
  throw Object.assign(new Error('REFERENCE_PROTECTED_CONTEXT_REQUIRED'),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 }
 const {instructions,format,task,strategy,version,fingerprint}=referenceWholeTaskDefinition();
 const raw=await requestReferencePlanFixture({...modelInput,ownedAppointments},{fetcher,tripDays,instructions,format,
  env:{OPENAI_API_KEY:'synthetic-not-a-provider-key',RIHLA_PLAN_MODEL:'synthetic-reference-whole'}});
 return {identity:{task,strategy,version,fingerprint},raw};
}
