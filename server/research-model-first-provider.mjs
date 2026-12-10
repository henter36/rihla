// Internal structured discovery uses the versioned definition and the
// existing metered discovery transport. No provider-specific planner.
// The raw response is only for the downstream checkpoint projection.
import {requestStructuredDiscovery,ProviderError} from './providers.mjs';
import {structuredDiscoveryDefinition,MODEL_FIRST_CALIBRATION_VERSION,MODEL_FIRST_VISIT_VERSION,MODEL_FIRST_SCHEDULE_VERSION,assertStructuredDiscoveryIdentity} from './research-model-first-definition.mjs';

export async function discoverStructured(input,{env=process.env,fetcher=fetch,profile='discovery',modelBudgetProfile='legacy',includeVisitProposals=false,modelFirstDefinition,ledger}={}){
 if(profile!=='discovery')throw new ProviderError('BAD_INPUT','الاكتشاف المنظم يدعم المرحلة الأساسية فقط');
 const legacyVersion=includeVisitProposals?MODEL_FIRST_VISIT_VERSION:MODEL_FIRST_CALIBRATION_VERSION;
 const identity=modelFirstDefinition===undefined?null:assertStructuredDiscoveryIdentity(modelFirstDefinition);
 if(identity&&includeVisitProposals&&identity.version!==MODEL_FIRST_VISIT_VERSION)throw new ProviderError('BAD_INPUT','تعريف الاكتشاف المنظم متعارض');
 // V3 remains opt-in and accepts only an explicitly injected transport.
 if(identity?.version===MODEL_FIRST_SCHEDULE_VERSION&&fetcher===fetch)throw new ProviderError('BAD_INPUT','اختبار التوقيت يتطلب ناقلًا محقونًا');
 const {instructions,format}=structuredDiscoveryDefinition(identity?.version??legacyVersion);
 return requestStructuredDiscovery(input,{env,fetcher,modelBudgetProfile,instructions,format,ledger});
}
