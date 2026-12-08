// Explicit per-leg transport policies. Preview only; no persisted Google content.
import { validateSelections,GEO_BUDGET } from './research-geo.mjs';
import { computeRoute } from './providers.mjs';
import { normalizePreferences,rankTransportOptions } from './research-preferences.mjs';
const fail=code=>Object.assign(Error(code),{code});
const safeCode=e=>typeof e?.code==='string'&&/^[A-Z_]{1,70}$/.test(e.code)?e.code:'MAP_PROVIDER_FAILED';
const int=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const modes=['walk','car','transit'];
const DAY=86400000,MIN=60000;
const dateOK=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
function formatter(zone){try{if(typeof zone!=='string'||!zone)throw Error();return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});}catch{throw fail('INVALID_TIME_ZONE')}}
function parts(ms,f){const p=Object.fromEntries(f.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return {date:p.year+'-'+p.month+'-'+p.day,minutes:Number(p.hour)*60+Number(p.minute),seconds:Number(p.second),wall:Date.parse(p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+':'+p.second+'Z')}}
export function localInstant(date,minutes,zone){
 if(!dateOK(date)||!int(minutes,0,1439))throw fail('LOCAL_TIME_INVALID');
 const f=formatter(zone),wall=Date.parse(date+'T00:00:00Z')+minutes*MIN,offsets=new Set();
 // Probe both sides of nearby offset changes; require a unique round trip.
 for(let i=-36;i<=36;i+=6){const t=wall+i*3600000;offsets.add(parts(t,f).wall-t);}
 const hits=[...offsets].map(o=>wall-o).filter(t=>{const p=parts(t,f);return p.date===date&&p.minutes===minutes&&p.seconds===0;});
 if(hits.length!==1)throw fail(hits.length?'AMBIGUOUS_LOCAL_TIME':'NONEXISTENT_LOCAL_TIME');
 return new Date(hits[0]).toISOString();
}
function localArrival(ms,day){
 const rounded=Math.ceil(ms/MIN)*MIN,p=parts(rounded,formatter(day.zone));
 if(p.date!==day.date)throw fail('OVERNIGHT_ROUTE_UNSUPPORTED');
 if(Date.parse(localInstant(p.date,p.minutes,day.zone))!==rounded)throw fail('AMBIGUOUS_LOCAL_TIME');
 return p.minutes;
}
function duration(s){return typeof s==='string'&&/^\d+(?:\.\d+)?s$/.test(s)?Number(s.slice(0,-1))*1000:null}
function stamp(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(s)&&Number.isFinite(Date.parse(s))?Date.parse(s):null}
const txt=s=>typeof s==='string'&&s.trim()?s:null;
function transitBoarding(s,cursor,start,local){
 if(s.travelMode!=='TRANSIT')throw fail('TRANSIT_STEP_UNSUPPORTED');
 const t=s.transitDetails,st=t?.stopDetails,depart=stamp(st?.departureTime),arrive=stamp(st?.arrivalTime);
 if(depart===null||arrive===null||depart<cursor||arrive<=depart||arrive-start>DAY)throw fail('TRANSIT_TIMELINE_CONFLICT');
 const depName=txt(st.departureStop?.name),arrName=txt(st.arrivalStop?.name);
 if(!depName||!arrName)throw fail('TRANSIT_STOP_MISSING');
 return {arrivalMs:arrive,boarding:{departureStop:depName,arrivalStop:arrName,departureTime:st.departureTime,arrivalTime:st.arrivalTime,departureLocal:local(depart),arrivalLocal:local(arrive),line:txt(t.transitLine?.nameShort)??txt(t.transitLine?.name),vehicle:txt(t.transitLine?.vehicle?.type),headsign:txt(t.headsign),stopCount:int(t.stopCount,0,10000)?t.stopCount:null,waitingMinutes:Math.ceil((depart-cursor)/MIN)}};
}
function reportedTransitFare(fare){
 const units=typeof fare?.units==='string'||typeof fare?.units==='number'?String(fare.units):'';
 const nanos=fare?.nanos??0;
 return fare&&/^[A-Z]{3}$/.test(fare.currencyCode??'')&&/^\d{1,12}$/.test(units)&&int(nanos,0,999999999)?{currency:fare.currencyCode,amount:Number(units)+nanos/1e9}:null;
}
function buildTransitTimeline(result,requestedAt,local){
 const start=stamp(requestedAt);
 if(start===null||!int(result.durationMinutes,0,1440))throw fail('INVALID_TRANSIT_DURATION');
 const steps=(Array.isArray(result.legs)?result.legs:[]).flatMap(l=>Array.isArray(l.steps)?l.steps:[]);
 if(!steps.length||steps.length>200)throw fail('TRANSIT_DETAILS_MISSING');
 let cursor=start,walking=0,walkingMeters=0,walkingDistanceKnown=true;
 const boardings=[];
 for(const s of steps){
  if(s.travelMode==='WALK'){
   const ms=duration(s.staticDuration);if(ms===null||!Number.isFinite(ms)||ms>DAY)throw fail('TRANSIT_WALK_DURATION_MISSING');
   cursor+=ms;walking+=ms;if(int(s.distanceMeters,0,100000000))walkingMeters+=s.distanceMeters;else walkingDistanceKnown=false;continue;
  }
  const {arrivalMs,boarding}=transitBoarding(s,cursor,start,local);
  boardings.push(boarding);
  cursor=arrivalMs;
 }
 if(!boardings.length)throw fail('TRANSIT_BOARDING_MISSING');
 // Use the later of reported route duration and reconstructed stop/walk
 // timeline. No departure of a different train is silently substituted.
 const arrivalMs=Math.max(cursor,start+result.durationMinutes*MIN);
 return {arrival:local(arrivalMs),arrivalMs,boardings,transfers:Math.max(0,boardings.length-1),walkingMinutes:Math.ceil(walking/MIN),walkingMeters:walkingDistanceKnown?walkingMeters:null,reportedFare:reportedTransitFare(result.transitFare)};
}
export function transitTimeline(result,requestedAt,day){
 return buildTransitTimeline(result,requestedAt,ms=>localArrival(ms,day));
}
// Return previews use absolute provider instants rather than same-day
// minute subtraction. Preserve dates when midnight or a clock fold occurs.
export function returnTransitTimeline(result,requestedAt,zone){
 const f=formatter(zone);
 const local=ms=>parts(Math.ceil(ms/MIN)*MIN,f);
 const timeline=buildTransitTimeline(result,requestedAt,ms=>local(ms).minutes);
 return {...timeline,arrivalDate:local(timeline.arrivalMs).date,boardings:timeline.boardings.map(b=>({...b,departureDate:local(Date.parse(b.departureTime)).date,arrivalDate:local(Date.parse(b.arrivalTime)).date}))};
}
export function transportPlan(manifest,saved){
 const source=saved?.result?.preview?.trip?.days;
 if(!Array.isArray(source)||source.length!==manifest.days.length)throw fail('INVALID_TRANSPORT_DRAFT');
 const days=manifest.days.map((d,i)=>{
  const raw=source[i];if(raw.id!==d.id||raw.date!==d.date||!dateOK(d.date))throw fail('INVALID_TRANSPORT_DRAFT');
  formatter(raw.zone);
  return {...d,zone:raw.zone};
 });
 return {fingerprint:manifest.fingerprint,days:days.map(d=>({id:d.id,date:d.date,zone:d.zone,mode:d.mode,legs:[...d.activities.map(a=>({to:a.id,label:a.title})),{to:'$return',label:'العودة'}]})),policyTemplate:{fingerprint:manifest.fingerprint,days:days.map(d=>({dayId:d.id,carAtStart:false,legs:[...d.activities.map(a=>({to:a.id,modes:[modes.includes(d.mode)?d.mode:'walk']})),{to:'$return',modes:[modes.includes(d.mode)?d.mode:'walk']}]}))},note:'اختر وسائل كل انتقال صراحة. لا تتوفر السيارة تلقائيًا. استخدم carAtStart فقط إذا كانت سيارة خاصة/مستأجرة موجودة عند نقطة البداية.'};
}
function validatePolicy(manifest,saved,policy){
 const plan=transportPlan(manifest,saved);
 const preferences=normalizePreferences(policy?.preferences);
 if(policy?.fingerprint!==plan.fingerprint||!Array.isArray(policy.days)||policy.days.length!==plan.days.length)throw fail('TRANSPORT_POLICY_MISMATCH');
 const map=new Map();
 for(const day of plan.days){
  const rows=policy.days.filter(d=>d?.dayId===day.id);
  if(rows.length!==1)throw fail('TRANSPORT_POLICY_MISMATCH');
  const p=rows[0];if(typeof p.carAtStart!=='boolean'||!Array.isArray(p.legs)||p.legs.length!==day.legs.length)throw fail('INVALID_TRANSPORT_POLICY');
  const legs=new Map();
  for(const l of p.legs){
   if(!day.legs.some(x=>x.to===l?.to)||legs.has(l.to)||!Array.isArray(l.modes)||!l.modes.length||l.modes.length>3||new Set(l.modes).size!==l.modes.length||!l.modes.every(m=>modes.includes(m))||l.modes.includes('car')&&!p.carAtStart)throw fail('INVALID_TRANSPORT_POLICY');
   legs.set(l.to,l.modes);
  }
  map.set(day.id,{zone:day.zone,carAtStart:p.carAtStart,legs});
 }
 return {map,preferences};
}
export async function previewTransport(manifest,saved,selection,policy,{route=computeRoute,env=process.env,fetcher=fetch,now=Date.now(),bufferMinutes=5,stopOnConflict=false,minActivityGap=0,allowEmptyReturn=false}={}){
 if(!int(bufferMinutes,0,60)||!Number.isFinite(now)||!int(minActivityGap,0,180)||typeof stopOnConflict!=='boolean'||typeof allowEmptyReturn!=='boolean')throw fail('INVALID_TRANSPORT_OPTIONS');
 const {selected,missing}=validateSelections(manifest,selection),{map:policies,preferences}=validatePolicy(manifest,saved,policy);
 const cache=new Map(),days=[];let attempts=0;
 for(const original of manifest.days){
  const p=policies.get(original.id),d={...original,zone:p.zone};
  const out={id:d.id,date:d.date,zone:d.zone,status:'tentative_multimodal_preview',activities:[],legs:[],issues:[]};
  const issue=(code,data={})=>out.issues.push({code,...data});
  let cursor=d.start,from=d.startSlot,car=p.carAtStart?selected.get(from):null,carUsed=false,known=true;
  if(!selected.get(from)||!selected.get(d.endSlot)||d.activities.some(a=>!selected.get(a.slot))){issue('PLACE_SELECTION_REQUIRED');known=false;}
  try{localInstant(d.date,d.start,d.zone);}catch(e){issue(safeCode(e));known=false;}
  const leg=async(to,target)=>{
   const fromId=selected.get(from),toId=selected.get(to),allowed=p.legs.get(target);
   if(fromId===toId){out.legs.push({from,to,target,mode:'same_place',departure:cursor,arrival:cursor,bufferMinutes:0,options:[]});return cursor;}
   const options=[];
   for(const mode of allowed){
    try{
     if(mode==='car'&&car!==fromId)throw fail('CAR_NOT_AT_ORIGIN');
     const departureTime=localInstant(d.date,cursor,d.zone),ms=Date.parse(departureTime);
     if(mode==='transit'&&(ms<now||ms>now+100*DAY))throw fail('TRANSIT_DATE_OUT_OF_RANGE');
     const key=JSON.stringify([fromId,toId,mode,mode==='transit'?departureTime:null]);
     if(!cache.has(key)){
      if(attempts>=GEO_BUDGET.routeRequests)throw fail('ROUTE_REQUEST_BUDGET_EXHAUSTED');
      attempts++;cache.set(key,Promise.resolve().then(()=>route({originPlaceId:fromId,destinationPlaceId:toId,mode,...(mode==='transit'?{departureTime}:{})},{env,fetcher})));
     }
     const r=await cache.get(key);
     if(r?.status!=='provider_response'||r.source!=='Google Maps'||!int(r.durationMinutes,0,1440)||r.distanceMeters!==null&&!int(r.distanceMeters,0,100000000))throw fail('INVALID_ROUTE_RESULT');
     const timeline=mode==='transit'?transitTimeline(r,departureTime,d):null;
     const arrival=localArrival((timeline?.arrivalMs??(ms+r.durationMinutes*MIN))+bufferMinutes*MIN,d);
     if(arrival<cursor||arrival>d.end)throw fail('ARRIVAL_AFTER_DAY_END');
     // A car already used today must be retrieved before ending the day.
     if(target==='$return'&&carUsed&&mode!=='car'&&car!==toId)throw fail('CAR_RETURN_REQUIRED');
     options.push({mode,status:'available_estimate',departure:cursor,arrival,durationMinutes:r.durationMinutes,distanceMeters:r.distanceMeters,bufferMinutes,retrievedAt:r.retrievedAt,transit:timeline??null});
    }catch(e){options.push({mode,status:'unavailable',reason:safeCode(e)});}
   }
   const ranking=rankTransportOptions(options,preferences),best=ranking.best;
   if(!best){issue('NO_ALLOWED_ROUTE',{from,to,target,options:ranking.options});return null;}
   if(best.mode==='car'){car=toId;carUsed=true;}
   out.legs.push({from,to,target,...best,options:ranking.options,decision:{requestedPriority:ranking.requestedPriority,effectivePriority:ranking.effectivePriority,warnings:ranking.warnings,costComparable:ranking.costComparable,comfortComparable:ranking.comfortComparable}});return best.arrival;
  };
  let previousEnd=null;
  for(const a of d.activities){
   const reach=known?await leg(a.slot,a.id):null;
   if(reach===null){known=false;issue('ARRIVAL_NOT_ESTABLISHED',{activityId:a.id});out.activities.push({...a,proposedStart:null});from=a.slot;continue;}
   const required=Math.max(reach,previousEnd===null?0:previousEnd+minActivityGap);
   const start=a.locked?a.start:Math.max(a.start,a.earliest,required);
   const conflict=required>start||start<a.earliest||start+a.duration>a.latest;
   if(required>start&&reach<=start)issue('MINIMUM_ACTIVITY_GAP_CONFLICT',{activityId:a.id});
   if(reach>start)issue('FIXED_ARRIVAL_CONFLICT',{activityId:a.id,arrival:reach,requiredStart:start});
   if(start<a.earliest||start+a.duration>a.latest)issue('ACTIVITY_WINDOW_CONFLICT',{activityId:a.id});
   out.activities.push({...a,proposedStart:start,shiftMinutes:start-a.start});
   cursor=Math.max(reach,start+a.duration);from=a.slot;previousEnd=start+a.duration;
   if(stopOnConflict&&conflict)known=false;
   if(cursor>=1440&&from!==d.endSlot){known=false;issue('OVERNIGHT_ROUTE_UNSUPPORTED');}
  }
  if(known){const reach=await leg(d.endSlot,'$return');out.returnArrival=reach;if(reach===null)issue('RETURN_NOT_ESTABLISHED');}
  else issue('RETURN_NOT_ESTABLISHED');
  if(carUsed&&car!==selected.get(d.endSlot))issue('CAR_NOT_RETURNED');
  if(!d.activities.length&&!allowEmptyReturn)issue('DAY_EMPTY');
  if(out.issues.length)out.status='blocked';
  days.push(out);
 }
 return {status:'multimodal_transport_preview',source:'Google Maps',canApprove:false,routeRequestsAttempted:attempts,budget:GEO_BUDGET,preferences,missing,days,summary:{daysFeasible:days.filter(d=>d.status!=='blocked').length,daysBlocked:days.filter(d=>d.status==='blocked').length},note:'مقارنة محلية وفق تفضيلات المسافر والقيود الملزمة لكل انتقال؛ ليست تحسينًا عالميًا. عند غياب قياسات المقارنة المرنة يعود الترتيب إلى الوقت مع تنبيه صريح. المواعيد والأجور تقديرية، ولا ضمان للتوفر أو حجز تذكرة. السيارة تحتاج موقفًا وإتاحة فعلية؛ لا تخزين لبيانات Google ولا تغيير للمسودة.'};
}
