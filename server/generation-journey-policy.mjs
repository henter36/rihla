import {MODEL_FIRST_SCHEDULE_VERSION,assertStructuredDiscoveryIdentity} from './research-model-first-definition.mjs';
import {validateModelBudgetProfile} from './research-model-budget.mjs';
// Bind replay to the policy actually used before the first external call.
// Only a digest is durable; no destination, host list or registry body is copied.
import {DEFAULT_SOURCE_REQUESTS,validateSourceBudget} from './research-source-budget.mjs';
import {createHash} from 'node:crypto';
import {validateSourceRegistry} from './research-source-coverage.mjs';
const fail=()=>Object.assign(new Error('STAGE_REQUIRES_REVIEW'),{code:'STAGE_REQUIRES_REVIEW'});
function compareHosts(a,b){
 if(a<b){return -1}
 if(a>b){return 1}
 return 0;
}
export function validateResearchStrategy(strategy='legacy'){
 if(!['legacy','model_first'].includes(strategy))throw fail();
 return strategy;
}
export function validateModelFirstIdentity(strategy,model){
 if(model===undefined)return undefined;
 if(strategy!=='model_first'||typeof model!=='string'||!model.trim()||model.trim()!==model)throw fail();
 return model;
}
function validateConsultedPolicy(enabled,definition){
 if(typeof enabled!=='boolean'||enabled&&definition?.version!==MODEL_FIRST_SCHEDULE_VERSION)throw fail();
}
export function journeyPolicyFingerprint({input,hosts,sourceRegistry,sourceBudget=DEFAULT_SOURCE_REQUESTS,modelBudgetProfile='legacy',researchStrategy='legacy',modelFirstModel,modelFirstDefinition,modelAvailability,consultedSourceFallback=false}={}){
 if(typeof input?.destination!=='string'||!input.destination.trim()||!Array.isArray(hosts)||!hosts.length||hosts.length>30||hosts.some(h=>typeof h!=='string'||!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(h)))throw fail();
 const allowed=[...new Set(hosts.map(h=>h.toLowerCase()))].sort(compareHosts);
 const registry=sourceRegistry==null?null:validateSourceRegistry(sourceRegistry,input.destination);
 const budget=validateSourceBudget(sourceBudget),profile=validateModelBudgetProfile(modelBudgetProfile),strategy=validateResearchStrategy(researchStrategy);
 const model=validateModelFirstIdentity(strategy,modelFirstModel);
 if(modelFirstDefinition!==undefined&&strategy!=='model_first')throw fail();
 const definition=modelFirstDefinition===undefined?undefined:assertStructuredDiscoveryIdentity(modelFirstDefinition);
 if(modelAvailability!==undefined&&definition?.version!==MODEL_FIRST_SCHEDULE_VERSION)throw fail();
 validateConsultedPolicy(consultedSourceFallback,definition);
 // Keep the original fingerprint for the default profile and bind every expansion.
 return createHash('sha256').update(JSON.stringify({version:1,destination:input.destination,hosts:allowed,registry,...(budget===DEFAULT_SOURCE_REQUESTS?{}:{sourceBudget:budget}),...(profile==='legacy'?{}:{modelBudgetProfile:profile}),...(strategy==='legacy'?{}:{researchStrategy:strategy}),...(model===undefined?{}:{modelFirstModel:model}),...(definition===undefined?{}:{modelFirstDefinition:definition}),...(modelAvailability===undefined?{}:{modelAvailability}),...(consultedSourceFallback?{consultedSourceFallback:true}:{})})).digest('hex');
}
export function assertJourneyPolicy(progress,context){
 if(!progress||progress.sourcePolicyFingerprint!==journeyPolicyFingerprint(context))throw fail();
}
