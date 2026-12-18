// #605: an owner-bound, request-local Google display read, not an HTTP route.
// No cache, persistence, search fallback or permission to send facts to a model.
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {meterProviderCall} from './provider-meter.mjs';
import {dailyLimit} from './provider-usage.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const placeId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
const id=x=>typeof x==='string'&&x.trim().length>0&&x.length<=256&&!/[\x00-\x1f\x7f]/.test(x);
const revision=x=>Number.isSafeInteger(x)&&x>=0;
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const invalid=()=>fail('PROVIDER_ERROR');
// displayName is a paid Details field; do not treat it as the IDs-only check.
const operation='place_details';

function ownedIdentity(store,scope){
 const trip=store.get(scope.tripId);
 if(trip?.id!==scope.tripId||trip.revision!==scope.tripRevision)return null;
 const list=store.readWishlist(scope.tripId);
 if(list?.tripId!==scope.tripId||list.revision!==scope.wishlistRevision||
    !list.items?.some(item=>item.id===scope.wishlistItemId))return null;
 const saved=store.readWishlistPlaceId(scope.tripId,scope.wishlistItemId);
 return placeId(saved)?saved:null;
}
function validScope(scope){
 return scope!=null&&id(scope.tripId)&&id(scope.wishlistItemId)&&revision(scope.tripRevision)&&revision(scope.wishlistRevision);
}
function safeUri(value){
 if(typeof value!=='string'||!value)return null;
 try{
  const url=new URL(value);
  if(url.protocol==='https:'&&!url.username&&!url.password)return url.href;
 }catch{/* malformed source link */}
 return null;
}
function thirdParty(raw){
 if(raw===undefined)return [];
 if(!Array.isArray(raw))throw invalid();
 return raw.map(row=>{
  if(!text(row?.provider,300))throw invalid();
  return {provider:row.provider.trim(),uri:safeUri(row.providerUri)};
 });
}
function projection(raw,saved,clock){
 if(raw?.id!==saved||!text(raw.displayName?.text,200))throw invalid();
 if(raw.formattedAddress!=null&&!text(raw.formattedAddress,300))throw invalid();
 const at=clock();
 if(!Number.isSafeInteger(at)||at<0||!Number.isFinite(new Date(at).getTime()))throw invalid();
 return {name:raw.displayName.text.trim(),address:raw.formattedAddress?.trim()??null,
  retrievedAt:new Date(at).toISOString(),attribution:{provider:'google_places',label:'Google Maps',thirdParty:thirdParty(raw.attributions)}};
}
async function requestDetails(saved,{env,ledger,fetcher,clock,signal}){
 const url='https://places.googleapis.com/v1/places/'+encodeURIComponent(saved)+'?languageCode=ar';
 const headers={'X-Goog-Api-Key':env.GOOGLE_MAPS_API_KEY,'X-Goog-FieldMask':'id,displayName,formattedAddress,attributions'};
 signal?.throwIfAborted();
 return meterProviderCall('places',operation,{env,ledger,fetcher,clock,descriptor:JSON.stringify([url,headers])},async()=>{
  let response;
  try{
   signal?.throwIfAborted();
   const timeout=AbortSignal.timeout(10000);
   response=await fetcher(url,{method:'GET',headers,redirect:'error',cache:'no-store',signal:signal?AbortSignal.any([signal,timeout]):timeout});
  }catch{throw fail('PROVIDER_UNAVAILABLE')}
  if(!response.ok)throw invalid();
  let raw;
  try{raw=await response.json()}catch{throw invalid()}
  return projection(raw,saved,clock);
 });
}
function validGrant(grant,binding){
 return grant!=null&&id(grant.runId)&&grant.displayAuthorized===true&&grant.budgetReserved===true&&isDeepStrictEqual(grant.binding,binding);
}
function configured({enabled,store,policy,env,ledger,fetcher,clock}){
 if(enabled!==true||typeof store?.get!=='function'||typeof store?.readWishlist!=='function'||typeof store?.readWishlistPlaceId!=='function'||
    typeof policy?.authorizeAndReserve!=='function'||typeof policy?.settle!=='function'||typeof ledger?.reserve!=='function'||typeof ledger?.finish!=='function'||
    !env?.GOOGLE_MAPS_API_KEY||!dailyLimit('places',env)||typeof fetcher!=='function'||typeof clock!=='function'){
  throw fail('WISHLIST_PLACE_DETAILS_DISABLED');
 }
}
async function settle(policy,runId,outcome){
 if(await policy.settle({runId,outcome})!==true)throw fail('WISHLIST_PLACE_DETAILS_SETTLEMENT_REQUIRED');
}
async function readReserved({store,scope,saved,policy,runId,config,signal}){
 let details;
 try{
  if(ownedIdentity(store,scope)!==saved)throw fail('WISHLIST_PLACE_SCOPE_CHANGED');
  details=await requestDetails(saved,{...config,signal});
 }catch{
  await settle(policy,runId,'failed');
  return null;
 }
 await settle(policy,runId,'response');
 // A deleted/rematched wish or changed itinerary during the paid request is
 // unavailable; never return another version's transient provider data.
 return !signal?.aborted&&ownedIdentity(store,scope)===saved?details:null;
}

// The store is already scoped to the authenticated owner. The host's trusted
// policy must authorize this specific user-triggered display lookup and reserve
// its trip allowance, then durably settle each attempt including failure.
// The provider descriptor has only the place ID, fixed field mask/language and
// credentials, not user, trip, wishlist, coordinates or a search query.
// The result is for this request's display only; HTTP/clients must avoid storing it.
export function createWishlistPlaceDetailsReader({enabled=false,store,policy,env,ledger,fetcher=globalThis.fetch,clock=Date.now}={}){
 configured({enabled,store,policy,env,ledger,fetcher,clock});
 const config={env:Object.freeze({...env}),ledger,fetcher,clock};
 return async (raw,{signal}={})=>{
  if(!validScope(raw)||signal?.aborted)return null;
  const scope=Object.freeze({tripId:raw.tripId,wishlistItemId:raw.wishlistItemId,
   tripRevision:raw.tripRevision,wishlistRevision:raw.wishlistRevision});
  const saved=ownedIdentity(store,scope);
  if(saved===null)return null;
  const binding=Object.freeze({...scope,placeId:saved,operation,nonce:randomUUID()});
  const grant=await policy.authorizeAndReserve({binding});
  if(!validGrant(grant,binding))return null;
  return readReserved({store,scope,saved,policy,runId:grant.runId,config,signal});
 };
}
