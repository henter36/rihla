// Internal structured discovery uses the versioned definition and the
// existing metered discovery transport. No provider-specific planner.
// The raw response is only for the downstream checkpoint projection.
import {requestStructuredDiscovery,ProviderError} from './providers.mjs';
import {structuredDiscoveryDefinition,MODEL_FIRST_CALIBRATION_VERSION,MODEL_FIRST_VISIT_VERSION} from './research-model-first-definition.mjs';

export async function discoverStructured(input,{env=process.env,fetcher=fetch,profile='discovery',modelBudgetProfile='legacy',includeVisitProposals=false,ledger}={}){
 if(profile!=='discovery')throw new ProviderError('BAD_INPUT','الاكتشاف المنظم يدعم المرحلة الأساسية فقط');
 const {instructions,format}=structuredDiscoveryDefinition(includeVisitProposals?MODEL_FIRST_VISIT_VERSION:MODEL_FIRST_CALIBRATION_VERSION);
 return requestStructuredDiscovery(input,{env,fetcher,modelBudgetProfile,instructions,format,ledger});
}
