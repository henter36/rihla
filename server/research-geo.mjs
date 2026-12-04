// Local, non-persistent route preview. No automatic selection of Places hits.
// No Google payloads are written to the trip or the research journal.
import { createHash } from 'node:crypto';
import { searchPlaces,computeRoute } from './providers.mjs';
import { venueNeedsResolution } from './research-replay.mjs';
const fail=code=>Object.assign(Error(code),{code});
const validId=id=>typeof id==='string'&&id.length<=256&&/^[A-Za-z0-9_-]+$/.test(id);
const codeOf=e=>typeof e?.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'MAP_PROVIDER_FAILED';
const placeholder=s=>venueNeedsResolution(s)||/تجريبي|افتراضي|placeholder|demo hotel|test hotel|^hotel$/i.test(s);
const modes=['walk','car'];
export const GEO_BUDGET=Object.freeze({placesPerRequest:1,routeRequests:24,notFinancialCap:true});
const isInt=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
export function geoManifest(saved){
 const trip=saved?.result?.preview?.trip,input=saved?.input;
 if(!trip||!Array.isArray(trip.days)||!trip.days.length||trip.days.length>45||typeof input?.destination!=='string'||!input.destination.trim())throw fail('INVALID_DRAFT');
 const labels=new Map(),days=[];
 const add=place=>{
  if(typeof place!=='string'||!place.trim()||place.length>500)throw fail('INVALID_PLACE');
  if(!labels.has(place))labels.set(place,{slot:'p'+(labels.size+1),label:place,query:placeholder(place)?null:place+' '+input.destination,requiresActualVenue:placeholder(place)});
  return labels.get(place).slot;
 };
 for(const d of trip.days){
  if(!isInt(d.start,0,1439)||!isInt(d.end,d.start+1,1440)||!Array.isArray(d.activities)||d.activities.length>40||typeof d.id!=='string')throw fail('INVALID_DAY');
  const startSlot=add(d.startPlace),endSlot=add(d.endPlace);
  const activities=d.activities.map(a=>{
   if(!isInt(a.start,0,1439)||!isInt(a.duration,1,1440)||a.start+a.duration>1440||!isInt(a.earliest??0,0,1440)||!isInt(a.latest??d.end,0,1440)||typeof a.id!=='string')throw fail('INVALID_ACTIVITY');
   return {id:a.id,title:a.title,slot:add(a.place),start:a.start,duration:a.duration,earliest:a.earliest??0,latest:Math.min(a.latest??d.end,d.end),locked:!!(a.fixed||a.bookingKey||a.completed)};
  });
  days.push({id:d.id,date:d.date,mode:d.mode,start:d.start,end:d.end,startSlot,endSlot,activities});
 }
 const places=[...labels.values()];
 const fingerprint=createHash('sha256').update(JSON.stringify({destination:input.destination,places,days})).digest('hex');
 return {status:'place_selection_required',canApprove:false,destination:input.destination,fingerprint,places,days,selectionTemplate:{fingerprint,places:Object.fromEntries(places.map(p=>[p.slot,{placeId:'',confirmed:false}]))},note:'اختر كل موقع فعليًا. لا تعتمد نتيجة البحث الأولى تلقائيًا؛ لا تحفظ أسماء أو عناوين Google في ملف الاختيار.'};
}
export async function findGeoPlace(manifest,slot,{query,search=searchPlaces,env=process.env,fetcher=fetch}={}){
 const p=manifest.places.find(x=>x.slot===slot);
 if(!p)throw fail('UNKNOWN_PLACE_SLOT');
 const q=query??p.query;
 if(typeof q!=='string'||!q.trim()||q.length>400)throw fail('ACTUAL_PLACE_QUERY_REQUIRED');
 const result=await search({query:q},{env,fetcher});
 return {status:'google_place_candidates',slot,label:p.label,query:q,source:'Google Maps',canApprove:false,places:result.places,note:'راجع الاسم والعنوان بنفسك ثم اختر Place ID. لا تحفظ هذه النتائج الخام في المشروع.'};
}
export function validateSelections(manifest,selection){
 if(!selection||selection.fingerprint!==manifest.fingerprint||!selection.places||typeof selection.places!=='object'||Array.isArray(selection.places))throw fail('SELECTION_DRAFT_MISMATCH');
 if(Object.keys(selection.places).some(s=>!manifest.places.some(p=>p.slot===s)))throw fail('UNKNOWN_PLACE_SLOT');
 const selected=new Map(),missing=[];
 for(const p of manifest.places){
  const s=selection.places[p.slot];
  if(s?.confirmed===true&&validId(s.placeId))selected.set(p.slot,s.placeId);
  else missing.push({slot:p.slot,label:p.label,reason:'PLACE_SELECTION_REQUIRED'});
 }
 return {selected,missing};
}
export async function previewGeoRoutes(manifest,selection,{route=computeRoute,env=process.env,fetcher=fetch,bufferMinutes=5}={}){
 if(!isInt(bufferMinutes,0,60))throw fail('INVALID_BUFFER');
 const {selected,missing}=validateSelections(manifest,selection);
 // Require the entire day's route including its return, before calling it
 // feasible. Missing slots are never replaced by rough distances.
 const days=[],cache=new Map();let attempts=0;
 for(const d of manifest.days){
  const out={id:d.id,date:d.date,mode:d.mode,activities:[],legs:[],issues:[],status:'tentative_route_preview'};
  const issue=(code,details={})=>out.issues.push({code,...details});
  if(!modes.includes(d.mode)){issue('MODE_REQUIRES_SEPARATE_ROUTING');out.status='blocked';days.push(out);continue;}
  let cursor=d.start,from=d.startSlot,known=true;
  const leg=async(to,departure)=>{
   const a=selected.get(from),b=selected.get(to),origin=from;
   if(!a||!b){issue('PLACE_SELECTION_REQUIRED',{from:origin,to});return null;}
   if(a===b){out.legs.push({from:origin,to,status:'same_selected_place',departure,arrival:departure,bufferMinutes:0});return departure;}
   const k=JSON.stringify([a,b,d.mode]);
   let result=cache.get(k);
   if(!result){
    if(attempts>=GEO_BUDGET.routeRequests){issue('ROUTE_REQUEST_BUDGET_EXHAUSTED',{from:origin,to});return null;}
    attempts++;
    try{
     const r=await route({originPlaceId:a,destinationPlaceId:b,mode:d.mode},{env,fetcher});
     if(r.status!=='provider_response'||r.source!=='Google Maps'||!isInt(r.durationMinutes,0,1440)||r.distanceMeters!==null&&!isInt(r.distanceMeters,0,100000000))throw fail('INVALID_ROUTE_RESULT');
     result={ok:true,minutes:r.durationMinutes,distanceMeters:r.distanceMeters,retrievedAt:r.retrievedAt};
    }catch(e){result={ok:false,code:codeOf(e)};}
    cache.set(k,result); // transient only; never persisted
   }
   if(!result.ok){issue(result.code,{from:origin,to});return null;}
   const arrival=departure+result.minutes+bufferMinutes;
   out.legs.push({from:origin,to,status:'provider_estimate',source:'Google Maps',departure,arrival,durationMinutes:result.minutes,distanceMeters:result.distanceMeters,retrievedAt:result.retrievedAt,bufferMinutes});
   return arrival;
  };
  for(const a of d.activities){
   const reach=known?await leg(a.slot,cursor):null;
   if(reach===null){known=false;issue('ARRIVAL_NOT_ESTABLISHED',{activityId:a.id});out.activities.push({...a,proposedStart:null});from=a.slot;continue;}
   const start=a.locked?a.start:Math.max(a.start,a.earliest,reach);
   if(reach>start)issue('FIXED_ARRIVAL_CONFLICT',{activityId:a.id,arrival:reach,requiredStart:start});
   if(start<a.earliest||start+a.duration>a.latest)issue('ACTIVITY_WINDOW_CONFLICT',{activityId:a.id});
   out.activities.push({...a,proposedStart:start,shiftMinutes:start-a.start});
   cursor=Math.max(reach,start+a.duration);from=a.slot;
  }
  if(known){
   const arrival=await leg(d.endSlot,cursor);
   if(arrival===null)issue('RETURN_NOT_ESTABLISHED');
   else if(arrival>d.end)issue('DAY_END_CONFLICT',{arrival,dayEnd:d.end});
   out.returnArrival=arrival;
  }else issue('RETURN_NOT_ESTABLISHED');
  if(!d.activities.length)issue('DAY_EMPTY');
  if(out.issues.length)out.status='blocked';
  days.push(out);
 }
 return {status:'geographic_preview',source:'Google Maps',canApprove:false,routeRequestsAttempted:attempts,budget:GEO_BUDGET,bufferMinutes,missing,days,summary:{daysWithoutRouteConflicts:days.filter(d=>d.status!=='blocked').length,daysBlocked:days.filter(d=>d.status==='blocked').length},note:'مسارات مزود تقديرية لحظية للمشي والسيارة، لا ضمان حركة مرور مستقبلية ولا تأكيد نشاط. لا تُحفظ تلقائيًا ولا تُعدّل الحجوزات.'};
}
