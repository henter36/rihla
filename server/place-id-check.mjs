// ID-only Places Details lookup. Google documents the Essentials IDs Only
// refresh SKU as no-charge. Still count every attempt under Places quotas.
// No name, address, coordinate, API error message or raw response is retained.
import {meterProviderCall} from './provider-meter.mjs';
import {ProviderError} from './providers.mjs';
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
const unavailable=()=>new ProviderError('PROVIDER_ERROR','تعذر التحقق من معرّف المكان');
async function decode(response){
 try{return await response.json()}catch{throw unavailable()}
}
export async function checkPlaceId(id,{env=process.env,fetcher=fetch,ledger,clock=Date.now,signal}={}){
 signal?.throwIfAborted();
 if(!validId(id)){throw new ProviderError('BAD_INPUT','معرّف مكان غير صالح')}
 if(!env.GOOGLE_MAPS_API_KEY){throw new ProviderError('NOT_CONFIGURED','Google Maps غير مفعّل')}
 const url='https://places.googleapis.com/v1/places/'+encodeURIComponent(id);
 const headers={'X-Goog-Api-Key':env.GOOGLE_MAPS_API_KEY,'X-Goog-FieldMask':'id'};
 return meterProviderCall('places','check_place_id',{env,fetcher,ledger,clock,descriptor:JSON.stringify([url,headers])},async()=>{
  let response;
  try{signal?.throwIfAborted();const timeout=AbortSignal.timeout(10000);response=await fetcher(url,{method:'GET',headers,redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout})}
  catch{throw new ProviderError('PROVIDER_UNAVAILABLE','تعذر الاتصال بالمزود')}
  if(response.status===404){
   const body=await decode(response);
   if(body?.error?.code===404&&body.error.status==='NOT_FOUND'){return {status:'not_found'}}
   throw unavailable();
  }
  if(!response.ok){throw unavailable()}
  const body=await decode(response);
  if(body?.id!==id){throw unavailable()}
  return {status:'valid'};
 });
}
