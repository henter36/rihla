// #383: explicit, operator-verified airport mapping + live Places Details.
// The mapping is supplied by a trusted service, never a traveler or search
// result. No Google content is cached. The paid lookup is not enabled by
// default; callers must explicitly inject this adapter.
import {meterProviderCall} from './provider-meter.mjs';
import {ProviderError} from './providers.mjs';
const airport=x=>typeof x==='string'&&/^[A-Z]{3}$/.test(x);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
const label=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[<>\x00-\x1f\x7f]/.test(x);
function source(x){
 if(!label(x,1000))return false;
 try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password}catch{return false}
}
function zone(x){
 if(!label(x,120))return false;
 try{new Intl.DateTimeFormat('en',{timeZone:x});return true}catch{return false}
}
function valid(row){
 return row!=null&&airport(row.airport)&&(row.terminal===null||label(row.terminal,80))&&id(row.placeId)&&zone(row.zone)&&label(row.label,300)&&source(row.sourceUrl);
}
function key(code,terminal){return JSON.stringify([code,terminal])}
function index(rows){
 if(!Array.isArray(rows))throw new Error('AIRPORT_REGISTRY_INVALID');
 const map=new Map();
 for(const row of rows){
  if(!valid(row))throw new Error('AIRPORT_REGISTRY_INVALID');
  const k=key(row.airport,row.terminal);
  if(map.has(k))throw new Error('AIRPORT_REGISTRY_DUPLICATE');
  const {airport,terminal,placeId,zone,label,sourceUrl}=row;
  map.set(k,Object.freeze({airport,terminal,placeId,zone,label,sourceUrl}));
 }
 return map;
}
async function fetchDetails(row,{env,fetcher,signal,ledger,clock}){
 signal?.throwIfAborted();
 if(!env.GOOGLE_MAPS_API_KEY)throw new ProviderError('NOT_CONFIGURED','Google Maps غير مفعّل');
 const url='https://places.googleapis.com/v1/places/'+encodeURIComponent(row.placeId);
 const headers={'X-Goog-Api-Key':env.GOOGLE_MAPS_API_KEY,'X-Goog-FieldMask':'id,types,timeZone'};
 return meterProviderCall('places','airport_identity',{env,fetcher,ledger,clock,descriptor:JSON.stringify([url,headers])},async()=>{
  const timeout=AbortSignal.timeout(10000);
  const response=await fetcher(url,{method:'GET',headers,redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout});
  if(!response.ok)throw new ProviderError('PROVIDER_ERROR','تعذر التحقق من هوية المطار');
  return response.json();
 });
}
export function createGoogleAirportLookup(rows,{env=process.env,fetcher=fetch,signal,ledger,clock=Date.now}={}){
 const map=index(rows);
 return async ({airport:code,terminal=null}={})=>{
  const row=map.get(key(code,terminal));
  if(!row)return [];
  let body;
  try{body=await fetchDetails(row,{env,fetcher,signal,ledger,clock})}catch{return []}
  // No code or terminal is inferred from the Google name. The mapping
  // must be independently checked by the operator. Do not use a moved
  // or different Place ID, or treat another kind of venue as an airport.
  if(body?.id!==row.placeId||body?.timeZone?.id!==row.zone||!Array.isArray(body?.types)||!body.types.includes('airport'))return [];
  return [{...row}];
 };
}
