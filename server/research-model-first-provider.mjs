// Internal, not wired to production or HTTP. The exact structured arm from
// calibration is sent using the existing metered discovery transport.
// The raw response is only for the downstream checkpoint projection.
import {requestStructuredDiscovery,ProviderError} from './providers.mjs';
import {calibrationRequests} from './research-model-first-calibration.mjs';

export async function discoverStructured(input,{env=process.env,fetcher=fetch,profile='discovery',modelBudgetProfile='legacy'}={}){
 if(profile!=='discovery')throw new ProviderError('BAD_INPUT','الاكتشاف المنظم يدعم المرحلة الأساسية فقط');
 const {C}=calibrationRequests(input,{model:env.OPENAI_MODEL,modelBudgetProfile});
 return requestStructuredDiscovery(input,{env,fetcher,modelBudgetProfile,instructions:C.instructions,format:C.text.format});
}
