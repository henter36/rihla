// Local, operator-only observability. Never store request bodies or raw errors.
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import {performance} from 'node:perf_hooks';
const context=new AsyncLocalStorage(),MIN=60000,DAY=1440*MIN;
const defaultPath=fileURLToPath(new URL('../.rihla-research/operations.sqlite',import.meta.url));
export const OBS_POLICY=Object.freeze({retentionDays:14,threshold:3,windowMinutes:10,cooldownMinutes:60,maxEvents:50000,maxAlerts:5000});
const operations=new Set(['health','usage_status','list_trips','list_trip_summaries','list_trip_actions','read_trip_now','read_preferences','update_preferences','read_privacy','create_privacy_request','create_trip','read_trip','read_trip_model','list_activity_offers','list_placement_options','propose_placement','add_note','route_review','route_approve','discover','generate_preview','generate_itinerary','generation_request_id','read_itinerary_draft','itinerary_route_review','itinerary_approve','itinerary_edit_preview','itinerary_edit_accept','private_edit_preview','active_replan','active_approve','list_sources','nearby_discovery','place_preview','route_preview','propose_edit','approve_edit','import_booking','unknown','provider_openai_discovery','provider_openai_review','provider_openai_supplement','provider_openai_extraction','provider_places_text_search','provider_routes_compute_route','provider_weather_hourly_forecast']);
const allowed={success:['ok'],partial:['partial'],blocked:['invalid_request','unauthorized','not_found','conflict','quota','duplicate','configuration'],failed:['provider_failure','provider_evidence','internal','aborted']};
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
const fail=code=>Object.assign(Error(code),{code});
const providerCodes=new Set(['PROVIDER_UNAVAILABLE','PROVIDER_ERROR','NO_ROUTE','EXTRACTION_UNAVAILABLE','EXTRACTION_ERROR','INVALID_EXTRACTION','WEATHER_CONNECTION_FAILED','WEATHER_ACCESS_DENIED','WEATHER_QUOTA_LIMIT','WEATHER_HTTP_ERROR','WEATHER_RESPONSE_INVALID']);
const evidenceCodes=new Set(['UNSOURCED_RESULT','EXTRACTION_REFUSED','EXTRACTION_INCOMPLETE','UNANCHORED_CITATIONS']);
export function classifyFailure(code,status=500){
 if(code==='PROVIDER_DUPLICATE_IN_FLIGHT')return {outcome:'blocked',category:'duplicate'};
 if(['PROVIDER_DAILY_LIMIT_REACHED','PROVIDER_DAILY_LIMIT_DISABLED'].includes(code)||status===429)return {outcome:'blocked',category:'quota'};
 if(['NOT_CONFIGURED','WEATHER_KEY_NOT_CONFIGURED','USAGE_LIMIT_INVALID','USAGE_RATE_CONFIG_INVALID'].includes(code))return {outcome:'blocked',category:'configuration'};
 if(providerCodes.has(code))return {outcome:'failed',category:'provider_failure'};
 if(evidenceCodes.has(code))return {outcome:'failed',category:'provider_evidence'};
 if(status===401||status===403)return {outcome:'blocked',category:'unauthorized'};
 if(status===404)return {outcome:'blocked',category:'not_found'};
 if(status===409)return {outcome:'blocked',category:'conflict'};
 if(status>=400&&status<500||code==='BAD_INPUT')return {outcome:'blocked',category:'invalid_request'};
 return {outcome:'failed',category:'internal'};
}
const exactOperations={'GET /health':'health','GET /usage':'usage_status','GET /me/trips':'list_trip_summaries','GET /me/preferences':'read_preferences','PUT /me/preferences':'update_preferences','GET /me/privacy':'read_privacy','POST /me/privacy/requests':'create_privacy_request','GET /trips':'list_trips','POST /trips':'create_trip','POST /research':'discover','POST /research/activities':'generate_preview','GET /itineraries/request-id':'generation_request_id','POST /itineraries/generate':'generate_itinerary','GET /research/sources':'list_sources','POST /discover/nearby':'nearby_discovery','POST /places/preview':'place_preview','POST /routes/preview':'route_preview'};
const operationPatterns=[
  [(method,path)=>method==='GET'&&/^\/itineraries\/[^/]+$/.test(path),'read_itinerary_draft'],
  [(method,path)=>['GET','POST'].includes(method)&&/^\/itineraries\/[^/]+\/route-review$/.test(path),'itinerary_route_review'],
  [(method,path)=>method==='POST'&&/^\/itineraries\/[^/]+\/approve$/.test(path),'itinerary_approve'],
  [(method,path)=>method==='POST'&&/^\/itineraries\/[^/]+\/edit-preview$/.test(path),'itinerary_edit_preview'],
  [(method,path)=>method==='POST'&&/^\/itineraries\/[^/]+\/edit-accept$/.test(path),'itinerary_edit_accept'],
  [(method,path)=>method==='POST'&&/^\/trips\/[^/]+\/edit-preview$/.test(path),'private_edit_preview'],
  [(method,path)=>['GET','POST'].includes(method)&&/^\/trips\/[^/]+\/active-replan$/.test(path),'active_replan'],
  [(method,path)=>method==='POST'&&/^\/trips\/[^/]+\/active-approve$/.test(path),'active_approve'],
  [(method,path)=>method==='GET'&&/^\/trips\/[^/]+$/.test(path),'read_trip'],
  [(method,path)=>method==='GET'&&/^\/trips\/[^/]+\/actions$/.test(path),'list_trip_actions'],
  [(method,path)=>method==='GET'&&/^\/trips\/[^/]+\/now$/.test(path),'read_trip_now'],
  [(method,path)=>method==='GET'&&/^\/trips\/[^/]+\/model$/.test(path),'read_trip_model'],
  [(method,path)=>method==='GET'&&/^\/trips\/[^/]+\/activities\/[^/]+\/offers$/.test(path),'list_activity_offers'],
  [(method,path)=>method==='POST'&&/^\/trips\/[^/]+\/placement-options$/.test(path),'list_placement_options'],
  [(method,path)=>method==='POST'&&/^\/trips\/[^/]+\/placement-options\/[^/]+\/propose$/.test(path),'propose_placement'],
  [(method,path)=>method==='POST'&&/^\/trips\/[^/]+\/notes$/.test(path),'add_note'],
  [(method,path)=>method==='POST'&&/^\/trips\/[^/]+\/proposals$/.test(path),'propose_edit'],
  [(method,path)=>method==='POST'&&/^\/trips\/[^/]+\/proposals\/[^/]+\/approve$/.test(path),'approve_edit'],
  [(method,path)=>['GET','POST'].includes(method)&&/^\/trips\/[^/]+\/proposals\/[^/]+\/route-review$/.test(path),'route_review'],
  [(method,path)=>method==='POST'&&/^\/trips\/[^/]+\/proposals\/[^/]+\/route-approve$/.test(path),'route_approve'],
  [(method,path)=>method==='POST'&&/^\/trips\/[^/]+\/bookings$/.test(path),'import_booking']
];
export function httpOperation(method,path) {
  const key=method+' '+path;
  if (Object.hasOwn(exactOperations,key)) {
    return exactOperations[key];
  }
  for (const [matches,name] of operationPatterns) {
    if (matches(method,path)) {
      return name;
    }
  }
  return 'unknown';
}
const nextStep=Object.freeze({provider_failure:'راجع حالة المزود والاتصال دون إعادة الطلب تلقائيًا.',provider_evidence:'راجع أدلة المصدر وجودة الاستخراج قبل الاعتماد.',internal:'راجع سلامة الخادم وقاعدة البيانات ومعرّف التتبع.'});
export function openOperations(path){
 if(typeof path!=='string'||!isAbsolute(path))throw fail('OBS_PATH_INVALID');
 let db;try{
  mkdirSync(dirname(path),{recursive:true,mode:0o700});db=new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS ops_events(id INTEGER PRIMARY KEY,trace TEXT NOT NULL,operation TEXT NOT NULL,outcome TEXT NOT NULL,category TEXT NOT NULL,at INTEGER NOT NULL,duration_ms INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS ops_event_window ON ops_events(operation,category,at); CREATE INDEX IF NOT EXISTS ops_event_at ON ops_events(at); CREATE TABLE IF NOT EXISTS ops_alerts(id INTEGER PRIMARY KEY,operation TEXT NOT NULL,category TEXT NOT NULL,at INTEGER NOT NULL,trace TEXT NOT NULL,error_count INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS ops_alert_window ON ops_alerts(operation,category,at);");
 }catch{try{db?.close()}catch{}throw fail('OBS_UNAVAILABLE')}
 function prune(now){
  const since=now-OBS_POLICY.retentionDays*DAY;
  db.prepare('DELETE FROM ops_events WHERE at<?').run(since);
  db.prepare('DELETE FROM ops_alerts WHERE at<?').run(since);
  db.prepare('DELETE FROM ops_events WHERE id IN (SELECT id FROM ops_events ORDER BY id DESC LIMIT -1 OFFSET ?)').run(OBS_POLICY.maxEvents);
  db.prepare('DELETE FROM ops_alerts WHERE id IN (SELECT id FROM ops_alerts ORDER BY id DESC LIMIT -1 OFFSET ?)').run(OBS_POLICY.maxAlerts);
 }
 return {
  record(event,now=Date.now()){
   const {traceId,operation,outcome,category,durationMs}=event??{};
   if(!uuid(traceId)||!operations.has(operation)||!Object.hasOwn(allowed,outcome)||!allowed[outcome].includes(category)||!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(durationMs)||durationMs<0||durationMs>DAY)throw fail('OBS_EVENT_INVALID');
   let begun=false;
   try{
    db.exec('BEGIN IMMEDIATE');begun=true;
    db.prepare('INSERT INTO ops_events(trace,operation,outcome,category,at,duration_ms) VALUES(?,?,?,?,?,?)').run(traceId,operation,outcome,category,now,durationMs);
    prune(now);let alert=null;
    if(outcome==='failed'&&Object.hasOwn(nextStep,category)){
     const n=Number(db.prepare('SELECT COUNT(*) AS n FROM ops_events WHERE operation=? AND category=? AND outcome=? AND at>=? AND at<=?').get(operation,category,'failed',now-OBS_POLICY.windowMinutes*MIN,now).n);
     const recent=db.prepare('SELECT 1 FROM ops_alerts WHERE operation=? AND category=? AND at>? AND at<=?').get(operation,category,now-OBS_POLICY.cooldownMinutes*MIN,now);
     if(n>=OBS_POLICY.threshold&&!recent){db.prepare('INSERT INTO ops_alerts(operation,category,at,trace,error_count) VALUES(?,?,?,?,?)').run(operation,category,now,traceId,n);alert={operation,category,traceId,count:n,nextStep:nextStep[category]};}
    }
    db.exec('COMMIT');begun=false;return {alert};
   }catch{
     if(begun){
      try{db.exec('ROLLBACK')}catch{warning()}
     }
     throw fail('OBS_UNAVAILABLE');
    }
  },
  summary({hours=24,now=Date.now(),traceId}={}){
   if(!Number.isInteger(hours)||hours<1||hours>OBS_POLICY.retentionDays*24||!Number.isSafeInteger(now)||now<0||traceId!==undefined&&!uuid(traceId))throw fail('OBS_QUERY_INVALID');
   prune(now);const since=now-hours*60*MIN;
   const rows=db.prepare('SELECT operation,outcome,category,duration_ms AS durationMs FROM ops_events WHERE at>=? AND at<=? ORDER BY duration_ms').all(since,now),grouped=new Map();
   for(const r of rows){
    if(!grouped.has(r.operation)){
     grouped.set(r.operation,{operation:r.operation,total:0,success:0,partial:0,blocked:0,failed:0,errors:{},times:[]});
    }
    const g=grouped.get(r.operation);
    g.total++;g[r.outcome]++;g.times.push(r.durationMs);
    if(r.outcome!=='success'){
     g.errors[r.category]=(g.errors[r.category]??0)+1;
    }
   }
   const metrics=[...grouped.values()].map(({times,...g})=>({...g,successRate:g.success/g.total,meanMs:Math.round(times.reduce((a,b)=>a+b,0)/g.total),p95Ms:times[Math.ceil(times.length*.95)-1]})).sort((a,b)=>a.operation.localeCompare(b.operation));
   const alerts=db.prepare('SELECT operation,category,at,trace AS traceId,error_count AS count FROM ops_alerts WHERE at>=? AND at<=? ORDER BY id DESC LIMIT 100').all(since,now).map(a=>({...a,nextStep:nextStep[a.category]??null}));
   const trace=traceId===undefined?undefined:db.prepare('SELECT operation,outcome,category,at,duration_ms AS durationMs FROM ops_events WHERE trace=? AND at>=? AND at<=? ORDER BY id LIMIT 200').all(traceId,since,now);
   return {status:'local_operator_metrics',windowHours:hours,policy:OBS_POLICY,metrics,alerts,...(traceId?{traceId,trace}:{})};
  },close(){db.close();}
 };
}
export function operationsPath(env=process.env){
 const path=env.RIHLA_OPERATIONS_DB||defaultPath;
 if(typeof path!=='string'||!isAbsolute(path)){
  throw fail('OBS_PATH_INVALID');
 }
 return path;
}
let warned=false;
function warning(){if(!warned){warned=true;console.error('RIHLA_OBSERVABILITY_UNAVAILABLE');}}
export function safeRecord(observer,event){if(observer)try{observer.record(event)}catch{warning()}}
export function traceContext(observer,traceId,fn){return context.run({observer,traceId},fn);}
const elapsed=start=>Math.min(DAY,Math.max(0,Math.round(performance.now()-start)));
export async function observeProvider(provider,operation,{env=process.env,fetcher=fetch}={},fn){
 const current=context.getStore();let observer=current?.observer,owned=false;
 if(!current&&fetcher===globalThis.fetch)try{observer=openOperations(operationsPath(env));owned=true}catch{warning()}
 if(!observer)return fn();
 const traceId=current?.traceId??randomUUID(),name='provider_'+provider+'_'+operation,start=performance.now();
 try{const result=await fn();safeRecord(observer,{traceId,operation:name,outcome:'success',category:'ok',durationMs:elapsed(start)});return result;}
 catch(e){safeRecord(observer,{traceId,operation:name,...classifyFailure(e?.code),durationMs:elapsed(start)});throw e;}
 finally{if(owned)try{observer.close()}catch{warning()}}
}
