// #605: metered transport for the versioned hours task, not an HTTP capability.
// The host must bind an authenticated owner store and its durable trip-spend
// policy. No live caller is registered by this module.
import {isDeepStrictEqual} from 'node:util';
import {randomUUID} from 'node:crypto';
import {discoveryRequestBody,requestStructuredDiscovery} from './providers.mjs';
import {openAIRate,reportedOpenAIUsage} from './provider-meter.mjs';
import {dailyLimit} from './provider-usage.mjs';
import {visitHoursTaskDefinition,visitHoursInput} from './visit-hours-task-definition.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const id=value=>typeof value==='string'&&value.trim().length>0&&value.length<=256&&!/[\x00-\x1f\x7f]/.test(value);
const revision=value=>Number.isSafeInteger(value)&&value>=0;
const identity=({task,version,fingerprint})=>({task,version,fingerprint});
const validScope=scope=>scope!=null&&id(scope.tripId)&&id(scope.wishlistItemId)&&typeof scope?.locationConsent==='boolean';

function ownedSnapshot(store,readPlace,scope){
 const trip=store.get(scope.tripId);
 if(trip?.id!==scope.tripId)throw fail('VISIT_HOURS_SCOPE_INVALID');
 const list=store.readWishlist(scope.tripId);
 const item=list?.items?.find(row=>row.id===scope.wishlistItemId);
 if(list?.tripId!==trip.id||!item||!revision(trip.revision)||!revision(list.revision))throw fail('VISIT_HOURS_SCOPE_INVALID');
 // The place projection comes from a trusted per-request read, not from
 // presumed persistable provider labels in the wishlist row.
 const place=readPlace({tripId:trip.id,wishlistItemId:item.id,tripRevision:trip.revision,wishlistRevision:list.revision});
 if(place==null||!id(place.title)||typeof place.place!=='string'||!place.place.trim())throw fail('VISIT_HOURS_PLACE_REQUIRED');
 const zones=new Set(trip.days.map(day=>day.zone));
 if(zones.size!==1)throw fail('VISIT_HOURS_SCOPE_INVALID');
 const dates=trip.days.map(day=>day.date);
 return {tripRevision:trip.revision,wishlistRevision:list.revision,source:item.source,
  input:visitHoursInput(place,dates,trip.days[0].zone)};
}
function acceptedGrant(grant,binding){
 return grant!=null&&id(grant.runId)&&grant.locationAuthorized===true&&grant.sourceDataAuthorized===true&&
  grant.budgetReserved===true&&isDeepStrictEqual(grant.binding,binding);
}
function transportConfig({enabled,store,readPlace,policy,env,ledger,fetcher}){
 if(enabled!==true||typeof store?.get!=='function'||typeof store?.readWishlist!=='function'||typeof readPlace!=='function'||
    typeof policy?.authorizeAndReserve!=='function'||typeof policy?.settle!=='function'||
    typeof ledger?.reserve!=='function'||typeof ledger?.finish!=='function'||typeof fetcher!=='function'||
    !env?.OPENAI_API_KEY||!env?.OPENAI_MODEL||!dailyLimit('openai',env)){
  throw fail('VISIT_HOURS_DISPATCH_DISABLED');
 }
 const settings=Object.freeze({...env});
 const rates=openAIRate(settings,settings.OPENAI_MODEL);
 const definition=visitHoursTaskDefinition();
 const body=discoveryRequestBody({}, {model:settings.OPENAI_MODEL});
 return {settings,rates,definition,limits:Object.freeze({model:settings.OPENAI_MODEL,
  maxToolCalls:body.max_tool_calls,maxOutputTokens:body.max_output_tokens})};
}
async function dispatchReserved({store,readPlace,scope,snapshot,policy,grant,config,fetcher,ledger}){
 let raw;
 try{
  // The policy may await a durable reservation. Check the exact owned list and
  // schedule again before any provider transport, including the place fields.
  if(!isDeepStrictEqual(ownedSnapshot(store,readPlace,scope),snapshot))throw fail('VISIT_HOURS_SCOPE_CHANGED');
  raw=await requestStructuredDiscovery(snapshot.input,{env:config.settings,fetcher,ledger,
   instructions:config.definition.instructions,format:config.definition.format});
 }catch(error){
  // Unknown outcomes still consume the reservation; never refund/retry here.
  await settle(policy,grant.runId,'failed',null);
  throw error;
 }
 await settle(policy,grant.runId,'response',reportedOpenAIUsage(raw,config.rates,'discovery'));
 return {runId:grant.runId,identity:identity(config.definition),raw};
}
async function settle(policy,runId,outcome,usage){
 if(await policy.settle({runId,outcome,usage})!==true)throw fail('VISIT_HOURS_SETTLEMENT_REQUIRED');
}

// authorizeAndReserve must be owner-scoped and durable: verify location
// consent (trip or validated one-request consent), rights to send the saved
// place facts, and reserve the existing trip budget for the stated limits.
// It returns a unique server run ID bound to the exact supplied revisions and
// task fingerprint only after all decisions pass. A refused/invalid grant is
// the policy's responsibility to close; we do not dispatch or settle it.
// settle records the terminal transport outcome, not evidence acceptance.
// No raw response is persisted here and no alternate provider is called.
// readPlace is synchronous and owner-scoped; it reads a request-local verified
// projection already obtained under its own lookup permission, without provider
// calls or persistence here. Never pass client labels or a Google cache as it.
export function createVisitHoursDispatcher({enabled=false,store,readPlace,policy,env,ledger,fetcher=globalThis.fetch}={}){
 const config=transportConfig({enabled,store,readPlace,policy,env,ledger,fetcher});
 return async ({scope,definition,input}={})=>{
  if(!validScope(scope)||!definition||!isDeepStrictEqual(identity(definition),identity(config.definition))){
   throw fail('VISIT_HOURS_SCOPE_INVALID');
  }
  const ownedScope=Object.freeze({tripId:scope.tripId,wishlistItemId:scope.wishlistItemId,locationConsent:scope.locationConsent});
  const snapshot=ownedSnapshot(store,readPlace,ownedScope);
  if(!isDeepStrictEqual(input,snapshot.input))throw fail('VISIT_HOURS_SCOPE_CHANGED');
  const binding=Object.freeze({tripId:ownedScope.tripId,wishlistItemId:ownedScope.wishlistItemId,
   tripRevision:snapshot.tripRevision,wishlistRevision:snapshot.wishlistRevision,fingerprint:config.definition.fingerprint,nonce:randomUUID()});
  const grant=await policy.authorizeAndReserve({binding,locationConsent:ownedScope.locationConsent,
   source:snapshot.source,input:structuredClone(snapshot.input),limits:config.limits});
  if(!acceptedGrant(grant,binding))throw fail('VISIT_HOURS_AUTHORIZATION_REQUIRED');
  return dispatchReserved({store,readPlace,scope:ownedScope,snapshot,policy,grant:{runId:grant.runId},config,fetcher,ledger});
 };
}
