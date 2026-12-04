import {meterProviderCall} from './provider-meter.mjs';
// Weather forecast adapter, intentionally transient. Forecast thresholds
// are planning heuristics, not official alerts, closure or safety advice.
import {localInstant} from './research-transport.mjs';
import {adaptationTemplate,assessAdaptation,ADAPTATION_BUDGET} from './research-adaptation.mjs';
const fail=code=>Object.assign(Error(code),{code});
const H=3600000,M=60000;
const n=(v,a,b)=>typeof v==='number'&&Number.isFinite(v)&&v>=a&&v<=b;
const text=s=>typeof s==='string'&&s.trim().length>0&&s.length<=500;
const stamp=s=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(s))return null;const t=Date.parse(s);return Number.isFinite(t)&&new Date(t).toISOString().slice(0,19)===s.slice(0,19)?t:null;};
export const WEATHER_BUDGET=Object.freeze({hours:72,requests:6,locations:20,pageSize:24,notFinancialCap:true});
export const WEATHER_THRESHOLDS=Object.freeze({precipitationProbability:60,feelsLikeC:35,gustKmh:50,thunderstormProbability:40});
function interval(d,start,end){
 const a=Date.parse(localInstant(d.date,start,d.zone));
 const b=end===1440?Date.parse(localInstant(new Date(Date.parse(d.date)+24*H).toISOString().slice(0,10),0,d.zone)):Date.parse(localInstant(d.date,end,d.zone));
 // Local wall-clock arithmetic is not valid across an offset transition.
 if(b-a!==(end-start)*M)throw fail('WEATHER_CLOCK_TRANSITION_UNSUPPORTED');
 return {start:a,end:b};
}
export function weatherTemplate(saved){
 const t=adaptationTemplate(saved),days=saved.result.preview.trip.days;
 const places=[...new Set(days.flatMap(d=>d.activities.filter(a=>!a.completed).map(a=>a.place)))];
 return {tripId:t.tripId,baseRevision:t.baseRevision,locations:places.map(place=>({place,latitude:null,longitude:null,confirmed:false,basis:''})),exposure:[]};
}
export function weatherPlan(saved,config,{now=Date.now()}={}){
 if(!Number.isFinite(now))throw fail('INVALID_WEATHER_CLOCK');
 const t=weatherTemplate(saved);
 if(!config||config.tripId!==t.tripId||config.baseRevision!==t.baseRevision||!Array.isArray(config.locations)||config.locations.length>WEATHER_BUDGET.locations||!Array.isArray(config.exposure??[]))throw fail('WEATHER_CONFIG_MISMATCH');
 // Validate the original draft and any supplied exposure facts before calls.
 assessAdaptation(saved,{tripId:t.tripId,baseRevision:t.baseRevision,signals:[],exposure:config.exposure??[]},{now});
 const known=new Map();
 for(const l of config.locations){
  if(!l||!t.locations.some(x=>x.place===l.place)||known.has(l.place)||typeof l.confirmed!=='boolean')throw fail('INVALID_WEATHER_LOCATION');
  if(l.confirmed&&(!n(l.latitude,-90,90)||!n(l.longitude,-180,180)||!text(l.basis)))throw fail('INVALID_WEATHER_LOCATION');
  known.set(l.place,l);
 }
 const hour=Math.floor(now/H)*H,limit=hour+WEATHER_BUDGET.hours*H;
 const activities=[],groups=new Map();
 for(const d of saved.result.preview.trip.days)for(const a of d.activities){
  if(a.completed)continue;
  const row={id:a.id,title:a.title,place:a.place,date:d.date,dayId:d.id,start:a.start,duration:a.duration,status:'forecast_required'};
  try{
   const w=interval(d,a.start,a.start+a.duration);
   if(w.end<=now)row.status='past';
   else if(w.start<now)row.status='in_progress';
   else if(w.end>limit)row.status='outside_forecast_horizon';
   else if(!known.get(a.place)?.confirmed)row.status='location_confirmation_required';
   else {
    const l=known.get(a.place),key=JSON.stringify([l.latitude,l.longitude]);
    if(!groups.has(key))groups.set(key,{latitude:l.latitude,longitude:l.longitude,places:[],hours:0});
    const g=groups.get(key);if(!g.places.includes(a.place))g.places.push(a.place);
    // Request enough hours to cover all eligible visits at the location.
    g.hours=Math.max(g.hours,Math.ceil((w.end-hour)/H));
    row.group=key;row.utcStart=w.start;row.utcEnd=w.end;
   }
  }catch(e){row.status=e.code??'WEATHER_LOCAL_TIME_UNSUPPORTED';}
  activities.push(row);
 }
 return {tripId:t.tripId,baseRevision:t.baseRevision,requestedAt:new Date(now).toISOString(),activities,groups:[...groups.values()],budget:WEATHER_BUDGET};
}
export async function googleWeatherPage(input,{env=process.env,fetcher=fetch}={}){
 const key=env.GOOGLE_WEATHER_API_KEY||env.GOOGLE_MAPS_API_KEY;
 if(!key)throw fail('WEATHER_KEY_NOT_CONFIGURED');
 if(!n(input.latitude,-90,90)||!n(input.longitude,-180,180)||!Number.isInteger(input.hours)||input.hours<1||input.hours>WEATHER_BUDGET.hours||input.pageToken!==undefined&&(!text(input.pageToken)||input.pageToken.length>500))throw fail('INVALID_WEATHER_REQUEST');
 const params={'key':key,'location.latitude':input.latitude,'location.longitude':input.longitude,hours:input.hours,pageSize:WEATHER_BUDGET.pageSize,unitsSystem:'METRIC',languageCode:'en',...(input.pageToken?{pageToken:input.pageToken}:{})};
 const url='https://weather.googleapis.com/v1/forecast/hours:lookup?'+Object.entries(params).map(([k,v])=>encodeURIComponent(k)+'='+encodeURIComponent(v)).join('&');
 return meterProviderCall('weather','hourly_forecast',{env,fetcher,descriptor:url},async()=>{
 let r;try{r=await fetcher(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});}catch{throw fail('WEATHER_CONNECTION_FAILED');}
 if(!r.ok)throw fail(r.status===403?'WEATHER_ACCESS_DENIED':r.status===429?'WEATHER_QUOTA_LIMIT':'WEATHER_HTTP_ERROR');
 let raw;try{raw=await r.json();}catch{throw fail('WEATHER_RESPONSE_INVALID');}
 if(!Array.isArray(raw?.forecastHours)||raw.forecastHours.length>WEATHER_BUDGET.pageSize||raw.nextPageToken!==undefined&&typeof raw.nextPageToken!=='string')throw fail('WEATHER_RESPONSE_INVALID');
 return raw;
 });
}
export function parseWeatherHour(h){
 const start=stamp(h?.interval?.startTime),end=stamp(h?.interval?.endTime);
 if(start===null||end===null||end-start!==H||start%H!==0)return null;
 const p=h.precipitation?.probability,prob=n(p?.percent,0,100)?p.percent:null;
 const type=['RAIN','SNOW','RAIN_AND_SNOW'].includes(p?.type)?p.type:null;
 const feels=h.feelsLikeTemperature,gust=h.wind?.gust;
 const feelsLikeC=feels?.unit==='CELSIUS'&&n(feels.degrees,-100,100)?feels.degrees:null;
 const gustKmh=gust?.unit==='KILOMETERS_PER_HOUR'&&n(gust.value,0,500)?gust.value:null;
 const thunderstormProbability=n(h.thunderstormProbability,0,100)?h.thunderstormProbability:null;
 const complete=prob!==null&&(prob===0||type!==null)&&feelsLikeC!==null&&gustKmh!==null&&thunderstormProbability!==null;
 const hazards=[];
 if(prob!==null&&prob>=WEATHER_THRESHOLDS.precipitationProbability){
  if(type==='RAIN'||type==='RAIN_AND_SNOW')hazards.push({kind:'rain',basis:'Forecast precipitation probability '+prob+'%'});
  if(type==='SNOW'||type==='RAIN_AND_SNOW')hazards.push({kind:'snow',basis:'Forecast snow probability '+prob+'%'});
 }
 if(feelsLikeC!==null&&feelsLikeC>=WEATHER_THRESHOLDS.feelsLikeC)hazards.push({kind:'heat',basis:'Forecast feels-like '+feelsLikeC+' C'});
 if(gustKmh!==null&&gustKmh>=WEATHER_THRESHOLDS.gustKmh)hazards.push({kind:'wind',basis:'Forecast gust '+gustKmh+' km/h'});
 if(thunderstormProbability!==null&&thunderstormProbability>=WEATHER_THRESHOLDS.thunderstormProbability)hazards.push({kind:'storm',basis:'Forecast thunderstorm probability '+thunderstormProbability+'%'});
 return {start,end,complete,hazards,metrics:{precipitationProbability:prob,precipitationType:type,feelsLikeC,gustKmh,thunderstormProbability}};
}
function covered(rows,start,end,{clear=false}={}){
 let cursor=start;
 for(const r of rows){if(r.end<=cursor)continue;if(r.start>cursor||!r.complete||clear&&r.hazards.length)return false;cursor=Math.max(cursor,r.end);if(cursor>=end)return true;}
 return false;
}
export async function previewWeather(saved,config,{now=Date.now(),page=googleWeatherPage,env=process.env,fetcher=fetch}={}){
 const plan=weatherPlan(saved,config,{now}),hour=Math.floor(now/H)*H;
 const datasets=new Map(),failures=[];let requests=0;
 // Round-robin pages so one location cannot consume the entire budget first.
 const states=plan.groups.map(g=>({g,token:undefined,tokens:new Set(),rows:new Map(),done:false,conflict:false}));
 for(let round=0;round<3;round++)for(const s of states){
  if(s.done||requests>=WEATHER_BUDGET.requests)continue;
  requests++;
  try{
   const r=await page({latitude:s.g.latitude,longitude:s.g.longitude,hours:s.g.hours,...(s.token?{pageToken:s.token}:{})},{env,fetcher});
   if(!Array.isArray(r?.forecastHours)||r.forecastHours.length>24)throw fail('WEATHER_RESPONSE_INVALID');
   for(const h of r.forecastHours){
    const parsed=parseWeatherHour(h);if(!parsed||parsed.start<hour||parsed.end>hour+s.g.hours*H)continue;
    const old=s.rows.get(parsed.start);
    if(old&&JSON.stringify(old)!==JSON.stringify(parsed)){s.conflict=true;continue;}
    s.rows.set(parsed.start,parsed);
   }
   const token=r.nextPageToken;
   if(!token)s.done=true;
   else if(!text(token)||s.tokens.has(token))throw fail('WEATHER_PAGINATION_INVALID');
   else{s.tokens.add(token);s.token=token;}
  }catch(e){s.done=true;failures.push({places:s.g.places,reason:typeof e?.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'WEATHER_PROVIDER_FAILED'});}
 }
 for(const s of states){
  const rows=s.conflict?[]:[...s.rows.values()].sort((a,b)=>a.start-b.start);
  if(s.conflict)failures.push({places:s.g.places,reason:'WEATHER_CONFLICTING_HOURS'});
  for(const place of s.g.places)datasets.set(place,rows);
 }
 const trip=saved.result.preview.trip,signals=[];
 const checkedAt=new Date(now).toISOString(),validUntil=new Date(now+H).toISOString();
 for(const d of trip.days){
  let w;try{w=interval(d,d.start,d.end);}catch{continue;}
  for(const [place,rows] of datasets){
   for(const h of rows){
    const lo=Math.max(w.start,h.start),hi=Math.min(w.end,h.end);
    if(lo>=hi||hi<=now)continue;
    for(const hazard of h.hazards){
     signals.push({id:'wx-'+(signals.length+1),kind:hazard.kind,severity:'disruptive',scope:'place',place,date:d.date,start:d.start+(lo-w.start)/M,end:d.start+(hi-w.start)/M,checkedAt,validUntil,source:'Google Weather API forecast',basis:hazard.basis+'; experimental planning threshold, not an official warning'});
    }
   }
  }
 }
 const signalLimitExceeded=signals.length>ADAPTATION_BUDGET.signals;
 const report={tripId:trip.id,baseRevision:trip.revision,signals:signalLimitExceeded?[]:signals,exposure:config.exposure??[]};
 const adaptation=signalLimitExceeded?null:assessAdaptation(saved,report,{now});
 // Even a proposed alternative needs complete forecast coverage, rather
 // than interpreting absent signals outside the forecast as good weather.
 if(adaptation)for(const item of adaptation.affected){
  const a=trip.days.flatMap(d=>d.activities).find(a=>a.id===item.activityId);
  item.alternatives=item.alternatives.filter(alt=>{
   const d=trip.days.find(d=>d.id===alt.dayId);
   try{const w=interval(d,alt.start,alt.start+alt.duration);return covered(datasets.get(a.place)??[],w.start,w.end,{clear:true});}catch{return false;}
  });
  if(item.action==='reschedule_review'&&!item.alternatives.length)item.action='no_forecast_supported_alternative';
 }
 if(adaptation)adaptation.summary.activitiesWithAlternatives=adaptation.affected.filter(a=>a.alternatives.length).length;
 const activities=plan.activities.map(a=>{
  if(a.status!=='forecast_required')return a;
  const rows=datasets.get(a.place)??[],complete=covered(rows,a.utcStart,a.utcEnd);
  return {...a,status:complete?'forecast_covered':'forecast_incomplete',hazardCount:rows.filter(r=>r.start<a.utcEnd&&r.end>a.utcStart).reduce((n,r)=>n+r.hazards.length,0)};
 });
 return {status:'weather_advisory_preview',source:'Google Weather API',canApprove:false,weatherRequestsAttempted:requests,openAIRequests:0,budget:WEATHER_BUDGET,thresholds:WEATHER_THRESHOLDS,requestedAt:checkedAt,expiresAt:validUntil,activities,failures,signalLimitExceeded,adaptation,summary:{forecastCovered:activities.filter(a=>a.status==='forecast_covered').length,forecastIncomplete:activities.filter(a=>a.status==='forecast_incomplete').length,outsideHorizon:activities.filter(a=>a.status==='outside_forecast_horizon').length,locationRequired:activities.filter(a=>a.status==='location_confirmation_required').length},note:'توقعات ومؤشرات تخطيط تجريبية، لا إثبات للسلامة أو التشغيل أو إغلاق رسمي. لا تخزين تلقائي ولا تنفيذ تعديل أو حجز. تحقق من التحذيرات الرسمية ومزود النشاط قرب الموعد.'};
}
