// T1 offline transport adapter: the existing provider request owns accounting.
// No HTTP route, live dispatch, coordinator or storage integration in this slice.
import {requestReferencePlanFixture,requestReferencePlanPilot} from './providers.mjs';
import {referencePlanTaskDefinition} from './reference-plan-task-definition.mjs';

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
