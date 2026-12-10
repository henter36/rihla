// Internal discovery adapter for a future explicitly authorized V3 pilot.
// No HTTP entry point, default transport, key or automatic live invocation.
import {discoverStructured} from './research-model-first-provider.mjs';
import {MODEL_FIRST_SCHEDULE_VERSION,structuredDiscoveryIdentity} from './research-model-first-definition.mjs';

export function createMeteredV3Discovery({ledger,fetcher}={}){
 if(typeof ledger?.reserve!=='function'||typeof ledger?.finish!=='function'||typeof fetcher!=='function'){
  throw new TypeError('V3_PILOT_METERED_TRANSPORT_REQUIRED');
 }
 const definition=structuredDiscoveryIdentity(MODEL_FIRST_SCHEDULE_VERSION);
 // The explicit ledger is mandatory: an injected fetcher alone bypasses
 // provider-meter's native-fetch detection. Keep the existing request builder,
 // limits and accounting rather than making a second provider client.
 return (input,options)=>discoverStructured(input,{...options,modelFirstDefinition:definition,includeVisitProposals:false,ledger,fetcher:(url,request)=>fetcher(url,request)});
}
