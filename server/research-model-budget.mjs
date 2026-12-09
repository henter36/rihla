// Trusted development profiles, not monetary limits or permission to spend.
// Each total is the sum of the maximum request profiles on the existing workflow.
const legacy=Object.freeze({providerRequests:4,toolCalls:34,outputTokens:59000});
const expanded=Object.freeze({providerRequests:5,toolCalls:64,outputTokens:105000});
const limits=Object.freeze({
 discovery:Object.freeze({tools:18,tokens:35000}),
 review:Object.freeze({tools:12,tokens:18000}),
 supplement:Object.freeze({tools:10,tokens:16000})
});
export function validateModelBudgetProfile(profile='legacy'){
 if(!['legacy','expanded_v1'].includes(profile)){
  throw Object.assign(new Error('INVALID_MODEL_BUDGET_PROFILE'),{code:'INVALID_MODEL_BUDGET_PROFILE'});
 }
 return profile;
}
export function modelJourneyBudget(profile){
 return validateModelBudgetProfile(profile)==='expanded_v1'?expanded:legacy;
}
export function expandedResearchLimits(profile,operation){
 if(validateModelBudgetProfile(profile)==='legacy')return null;
 if(!Object.hasOwn(limits,operation)){
  throw Object.assign(new Error('INVALID_MODEL_BUDGET_OPERATION'),{code:'INVALID_MODEL_BUDGET_OPERATION'});
 }
 return limits[operation];
}

const legacyCandidates=Object.freeze({primary:12,supplement:6,total:18,supplementPool:12});
const expandedCandidates=Object.freeze({primary:16,supplement:12,total:28,supplementPool:30});
export function candidateBudget(profile){
 return validateModelBudgetProfile(profile)==='expanded_v1'?expandedCandidates:legacyCandidates;
}
export function discoveryCandidateLimit(profile,allowEmpty=false){
 const budget=candidateBudget(profile);
 return allowEmpty?budget.supplementPool:budget.primary;
}

// Metadata uses the same ceilings as the actual request. These are not usage.
export function reviewOperationBudget(profile,operation){
 const expanded=expandedResearchLimits(profile,operation);
 const limits=expanded??(operation==='review'?{tools:8,tokens:12000}:{tools:6,tokens:10000});
 return {maxToolCalls:limits.tools,maxOutputTokens:limits.tokens};
}
