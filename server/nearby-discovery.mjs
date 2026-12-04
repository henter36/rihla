// One-shot place discovery. Never call the language model or trip store.
import {coordinates} from './routing-point.mjs';
import {searchNearbyText,computeRoute} from './providers.mjs';
const fail=code=>Object.assign(Error(code),{code,status:400});
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const int=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const categoryText={restaurant:'مطاعم',activity:'أنشطة سياحية وأماكن ترفيه',market:'أسواق ومتاجر',service:'خدمات محلية'};
const rad=n=>n*Math.PI/180;
function distance(a,b){
 const s=Math.sin(rad(b.latitude-a.latitude)/2)**2+Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(rad(b.longitude-a.longitude)/2)**2;
 return 6371000*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,s))));
}
export const NEARBY_LIMITS=Object.freeze({placesRequests:1,routeRequests:3,results:5,minRadiusMeters:1000,maxRadiusMeters:20000,notFinancialCap:true});
export function normalizeNearby(raw){
 if(!only(raw,['query','category','origin','radiusMeters','openNow','rank','routeMode','consent','outing'])||raw.consent!==true||raw.query!==undefined&&!text(raw.query,120)||raw.category!==undefined&&!Object.hasOwn(categoryText,raw.category)||!raw.query&&!raw.category||raw.openNow!==undefined&&typeof raw.openNow!=='boolean'||raw.rank!==undefined&&!['relevance','distance'].includes(raw.rank)||raw.routeMode!==undefined&&!['walk','car'].includes(raw.routeMode))throw fail('NEARBY_INPUT_INVALID');
 const outing=raw.outing;
 if(outing!==undefined&&(!only(outing,['availableMinutes','visitMinutes'])||!int(outing.availableMinutes,30,480)||!int(outing.visitMinutes,10,360)||outing.visitMinutes+10>outing.availableMinutes||!raw.routeMode||raw.origin?.kind!=='point'))throw fail('NEARBY_OUTING_INVALID');
 const origin=raw.origin,query=[raw.category?categoryText[raw.category]:null,raw.query?.trim()].filter(Boolean).join(' — ');
 if(!obj(origin))throw fail('NEARBY_ORIGIN_REQUIRED');
 if(origin.kind==='locality'){
  if(!only(origin,['kind','locality'])||!text(origin.locality,160)||raw.radiusMeters!==undefined||raw.rank==='distance'||raw.routeMode!==undefined)throw fail('NEARBY_LOCALITY_INVALID');
  return {query:query+' — '+origin.locality.trim(),kind:'locality',openNow:raw.openNow===true,rank:'relevance',routeMode:null,point:null,radius:null,accuracy:null};
 }
 if(!only(origin,['kind','point','accuracyMeters'])||origin.kind!=='point'||!only(origin.point,['latitude','longitude'])||!int(raw.radiusMeters,NEARBY_LIMITS.minRadiusMeters,NEARBY_LIMITS.maxRadiusMeters)||origin.accuracyMeters!==undefined&&!int(origin.accuracyMeters,0,20000))throw fail('NEARBY_POINT_INVALID');
 const p=coordinates(origin.point);
 if(!p)throw fail('NEARBY_POINT_INVALID');
 // Round coordinates to a coarse grid (~111m latitude). The uncertainty
 // allowance is a conservative planning assumption, not measured accuracy.
 const point={latitude:Number(p.latitude.toFixed(3)),longitude:Number(p.longitude.toFixed(3))};
 const accuracy=Math.max(160,origin.accuracyMeters??160);
 if(accuracy>=raw.radiusMeters)throw fail('NEARBY_ACCURACY_EXCEEDS_RADIUS');
 return {query,kind:'point',point,radius:raw.radiusMeters,accuracy,outing:outing??null,openNow:raw.openNow===true,rank:raw.rank??'distance',routeMode:raw.routeMode??null};
}
export async function nearbyDiscovery(raw,{env=process.env,fetcher=fetch,search=searchNearbyText,route=computeRoute,recommendationGate}={}){
 const p=normalizeNearby(raw);
 const report=await search({query:p.query,...(p.point?{point:p.point,radius:p.radius}:{}),openNow:p.openNow,rank:p.rank},{env,fetcher});
 if(!Array.isArray(report?.places))throw Object.assign(Error('Invalid place response'),{code:'PROVIDER_ERROR',status:502});
 const found=[],seen=new Set();let missingLocation=0,outside=0,excludedByPolicy=0;
 for(const x of report.places.slice(0,5)){
  if(typeof x?.placeId!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(x.placeId)||!text(x.name,500)||seen.has(x.placeId))continue;
  seen.add(x.placeId);let d=null;
  if(p.point){
   const loc=coordinates(x.point);
   if(!loc){missingLocation++;continue}
   d=distance(p.point,loc);
   if(d>p.radius){outside++;continue}
  }
  if(recommendationGate?.nearby(x.placeId)==='excluded'){excludedByPolicy++;continue}
  found.push({placeId:x.placeId,name:x.name,address:x.address??null,mapUrl:x.mapUrl??null,approxDistanceMeters:d===null?null:Math.round(d/100)*100,openingStatus:'unknown',providerOpenNowFilterRequested:p.openNow,route:null,routeStatus:p.routeMode?'not_checked':'not_requested'});
 }
 if(p.rank==='distance')found.sort((a,b)=>a.approxDistanceMeters-b.approxDistanceMeters||a.placeId.localeCompare(b.placeId));
 let routeRequests=0;
 if(p.outing){
  // Reuse the existing three-request budget. Verify both directions for
  // one candidate when possible; remaining candidates are clearly unknown.
  const bufferMinutes=10,limit=NEARBY_LIMITS.routeRequests;
  let stopped=false;
  const estimate=async endpoints=>{
   routeRequests++;
   const r=await route({...endpoints,mode:p.routeMode},{env,fetcher});
   if(r?.status!=='provider_response'||r.source!=='Google Maps'||!int(r.durationMinutes,0,1440))throw Error('INVALID_ROUTE');
   return r;
  };
  for(const place of found){
   place.outing={status:'not_checked',outboundMinutes:null,returnMinutes:null,visitMinutes:p.outing.visitMinutes,bufferMinutes,totalMinutes:null,remainingMinutes:null};
  }
  for(const place of found){
   if(stopped||routeRequests>=limit)break;
   if(recommendationGate?.nearby(place.placeId)==='excluded')continue;
   const o=place.outing;
   try{
    const a=await estimate({originPoint:p.point,destinationPlaceId:place.placeId});
    o.outboundMinutes=a.durationMinutes;
    place.route={mode:p.routeMode,durationMinutes:a.durationMinutes,distanceMeters:int(a.distanceMeters,0,100000000)?a.distanceMeters:null,retrievedAt:a.retrievedAt??null,origin:'approximate_search_center',trafficConfirmed:false};
    place.routeStatus='provider_estimate';
    if(a.durationMinutes+o.visitMinutes+bufferMinutes>p.outing.availableMinutes){o.status='exceeds_budget_without_return';continue}
    if(routeRequests>=limit){o.status='return_not_checked';break}
    const b=await estimate({originPlaceId:place.placeId,destinationPoint:p.point});
    o.returnMinutes=b.durationMinutes;o.totalMinutes=o.outboundMinutes+o.returnMinutes+o.visitMinutes+bufferMinutes;
    o.remainingMinutes=p.outing.availableMinutes-o.totalMinutes;
    o.status=o.remainingMinutes>=0?'fits_estimated_budget':'exceeds_estimated_budget';
   }catch(e){
    o.status='route_unavailable';
    if(o.outboundMinutes===null)place.routeStatus='unavailable';
    if(['PROVIDER_DAILY_LIMIT_REACHED','PROVIDER_DAILY_LIMIT_DISABLED','USAGE_LEDGER_UNAVAILABLE'].includes(e?.code))stopped=true;
   }
  }
  const priority={fits_estimated_budget:0,return_not_checked:1,not_checked:2,route_unavailable:3,exceeds_estimated_budget:4,exceeds_budget_without_return:5};
  found.sort((a,b)=>priority[a.outing.status]-priority[b.outing.status]||(a.outing.totalMinutes??Infinity)-(b.outing.totalMinutes??Infinity)||a.approxDistanceMeters-b.approxDistanceMeters||a.placeId.localeCompare(b.placeId));
 }else if(p.routeMode){
  for(const place of found.slice(0,NEARBY_LIMITS.routeRequests)){
   if(recommendationGate?.nearby(place.placeId)==='excluded')continue;
   routeRequests++;
   try{
    const r=await route({originPoint:p.point,destinationPlaceId:place.placeId,mode:p.routeMode},{env,fetcher});
    if(r?.status!=='provider_response'||r.source!=='Google Maps'||!int(r.durationMinutes,0,1440))throw Error('INVALID_ROUTE');
    place.route={mode:p.routeMode,durationMinutes:r.durationMinutes,distanceMeters:int(r.distanceMeters,0,100000000)?r.distanceMeters:null,retrievedAt:r.retrievedAt??null,origin:'approximate_search_center',trafficConfirmed:false};
    place.routeStatus='provider_estimate';
   }catch(e){
    place.routeStatus='unavailable';
    if(['PROVIDER_DAILY_LIMIT_REACHED','PROVIDER_DAILY_LIMIT_DISABLED','USAGE_LEDGER_UNAVAILABLE'].includes(e?.code))break;
   }
  }
  found.sort((a,b)=>(a.route?.durationMinutes??Infinity)-(b.route?.durationMinutes??Infinity)||(a.approxDistanceMeters??Infinity)-(b.approxDistanceMeters??Infinity)||a.placeId.localeCompare(b.placeId));
 }
 // An exclusion may be approved while awaiting route estimates.
 if(recommendationGate)for(let i=found.length-1;i>=0;i--)if(recommendationGate.nearby(found[i].placeId)==='excluded'){found.splice(i,1);excludedByPolicy++}
 return {status:'nearby_candidates',source:'Google Maps',retrievedAt:report.retrievedAt??null,originKind:p.kind,minimumUncertaintyMeters:p.accuracy,radiusMeters:p.radius,radiusBasis:p.point?'rounded_search_center':null,rank:p.outing?'round_trip_time_budget_estimate':p.routeMode?'measured_subset_travel_time':p.rank==='distance'?'straight_line_approximate':'provider_relevance',places:found,...(p.outing?{outing:{...p.outing,bufferMinutes:10,returnToSearchCenter:true,openingHoursVerified:false,capacityVerified:false,semantics:'estimated_outbound_visit_return_not_guaranteed'}}:{}),excludedOutsideRadius:outside,excludedUnknownLocation:missingLocation,...(recommendationGate?{excludedByPolicy}:{}),placesRequests:1,routeRequests,canApprove:false,openingHoursVerified:false,note:'نتائج محدودة من المزود وليست شاملة. المسافة خط مستقيم من نقطة تقريبية؛ تقدير المسار ليس زمن وصول مضمونًا. فلتر مفتوح الآن لا يثبت ساعات التشغيل. لا حجز أو تغيير للرحلة أو حفظ للموقع.'};
}
