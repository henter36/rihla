import {liveCalibration,CALIBRATION_TIMEOUT_MS} from './reference-whole-pilot-selection.mjs';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
// Project-wide, persistent daily attempt quotas for supported paid APIs.
// No request content, credentials, URLs, IPs or personal identifiers stored.
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname,isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
export const USAGE_ZONE='Asia/Riyadh';
const defaultPath=fileURLToPath(new URL('../.rihla-research/provider-usage.sqlite',import.meta.url));
const definitions=Object.freeze({
 places:{fixed:100,env:'RIHLA_PLACES_DAILY_LIMIT',operations:['text_search','check_place_id','airport_identity','place_details']},
 routes:{fixed:200,env:'RIHLA_ROUTES_DAILY_LIMIT',operations:['compute_route']},
 openai:{fixed:null,env:'RIHLA_OPENAI_DAILY_LIMIT',operations:['discovery','review','supplement','extraction']},
 weather:{fixed:null,env:'RIHLA_WEATHER_DAILY_LIMIT',operations:['hourly_forecast']}
});
const fail=code=>Object.assign(Error(code),{code});
export function usageDay(now=Date.now()){
 if(!Number.isFinite(now))throw fail('USAGE_CLOCK_INVALID');
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:USAGE_ZONE,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day;
}
export function dailyLimit(provider,env){
 if(!Object.hasOwn(definitions,provider))throw fail('USAGE_PROVIDER_INVALID');
 const d=definitions[provider],raw=env[d.env];
 if(raw===undefined||raw==='')return d.fixed??0;
 if(typeof raw!=='string'||!/^(0|[1-9]\d{0,6})$/.test(raw))throw fail('USAGE_LIMIT_INVALID');
 const n=Number(raw);
 if(!Number.isSafeInteger(n)||n>1000000||d.fixed!==null&&n>d.fixed)throw fail('USAGE_LIMIT_INVALID');
 return n;
}
export function usagePath(env){
 const path=env.RIHLA_USAGE_DB||defaultPath;
 if(typeof path!=='string'||!isAbsolute(path)||path.includes('\0')||path.endsWith('/'))throw fail('USAGE_DB_PATH_INVALID');
 return path;
}
function validateReservation(provider,operation,limit,holdMs,descriptor){
 if(!Number.isSafeInteger(holdMs)||holdMs<300000)throw fail('USAGE_HOLD_INVALID');
 if(!Object.hasOwn(definitions,provider)||!definitions[provider].operations.includes(operation))throw fail('USAGE_OPERATION_INVALID');
 if(!Number.isSafeInteger(limit)||limit<0||limit>1000000||definitions[provider].fixed!==null&&limit>definitions[provider].fixed)throw fail('USAGE_LIMIT_INVALID');
 if(limit===0)throw fail('PROVIDER_DAILY_LIMIT_DISABLED');
 if(descriptor!==null&&(typeof descriptor!=='string'||descriptor.length>4000000))throw fail('USAGE_DESCRIPTOR_INVALID');
}
export function openUsageLedger(path){
 if(typeof path!=='string'||!isAbsolute(path))throw fail('USAGE_DB_PATH_INVALID');
 let db;
 try{
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  db=new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS daily_attempts(day TEXT NOT NULL,provider TEXT NOT NULL,attempts INTEGER NOT NULL CHECK(attempts>=0),PRIMARY KEY(day,provider)); CREATE TABLE IF NOT EXISTS operation_attempts(day TEXT NOT NULL,provider TEXT NOT NULL,operation TEXT NOT NULL,attempts INTEGER NOT NULL CHECK(attempts>=0),PRIMARY KEY(day,provider,operation)); CREATE TABLE IF NOT EXISTS metering_secret(id INTEGER PRIMARY KEY CHECK(id=1),secret TEXT NOT NULL); CREATE TABLE IF NOT EXISTS in_flight_requests(key TEXT PRIMARY KEY,attempt_id TEXT NOT NULL,expires_at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS usage_events(id TEXT PRIMARY KEY,day TEXT NOT NULL,provider TEXT NOT NULL,operation TEXT NOT NULL,started_at INTEGER NOT NULL,finished_at INTEGER,outcome TEXT NOT NULL CHECK(outcome IN (\'pending\',\'response\',\'failed\')),input_tokens INTEGER,cached_tokens INTEGER,output_tokens INTEGER,reasoning_tokens INTEGER,search_calls INTEGER,estimated_usd REAL); CREATE INDEX IF NOT EXISTS usage_events_day ON usage_events(day,provider,operation);');
  db.prepare('INSERT OR IGNORE INTO metering_secret(id,secret) VALUES(1,?)').run(randomBytes(32).toString('hex'));
 }catch{try{db?.close()}catch{}throw fail('USAGE_LEDGER_UNAVAILABLE');}
 return {
  reserve(provider,operation,limit,now=Date.now(),descriptor=null,holdMs=300000){
   validateReservation(provider,operation,limit,holdMs,descriptor);
   const day=usageDay(now);let begun=false;
   try{
    db.exec('BEGIN IMMEDIATE');begun=true;
    let key=null,id=null;
    if(descriptor!==null){
     const secret=db.prepare('SELECT secret FROM metering_secret WHERE id=1').get().secret;
     key=createHmac('sha256',secret).update(JSON.stringify([provider,operation,descriptor])).digest('hex');
     db.prepare('DELETE FROM in_flight_requests WHERE expires_at<=?').run(now);
     if(db.prepare('SELECT 1 FROM in_flight_requests WHERE key=?').get(key))throw fail('PROVIDER_DUPLICATE_IN_FLIGHT');
     id=randomUUID();
    }
    const row=db.prepare('INSERT INTO daily_attempts(day,provider,attempts) VALUES(?,?,1) ON CONFLICT(day,provider) DO UPDATE SET attempts=attempts+1 WHERE attempts<? RETURNING attempts').get(day,provider,limit);
    if(!row){db.exec('ROLLBACK');begun=false;throw fail('PROVIDER_DAILY_LIMIT_REACHED');}
    db.prepare('INSERT INTO operation_attempts(day,provider,operation,attempts) VALUES(?,?,?,1) ON CONFLICT(day,provider,operation) DO UPDATE SET attempts=attempts+1').run(day,provider,operation);
    if(id){db.prepare('INSERT INTO in_flight_requests(key,attempt_id,expires_at) VALUES(?,?,?)').run(key,id,now+holdMs);db.prepare("INSERT INTO usage_events(id,day,provider,operation,started_at,outcome) VALUES(?,?,?,?,?,'pending')").run(id,day,provider,operation,now);}
    db.exec('COMMIT');begun=false;
    return {day,provider,operation,attempts:Number(row.attempts),limit,...(id?{attemptId:id}:{})};
   }catch(e){
    if(begun){
     try{db.exec('ROLLBACK')}catch{
      // Keep the original reservation failure when rollback also fails.
     }
    }
    if(['PROVIDER_DAILY_LIMIT_REACHED','PROVIDER_DUPLICATE_IN_FLIGHT'].includes(e.code)){
     throw e;
    }
    throw fail('USAGE_LEDGER_UNAVAILABLE');
   }
  },
  finish(attemptId,outcome,metrics={},now=Date.now()){
   if(!['response','failed'].includes(outcome)||typeof attemptId!=='string'||!Number.isFinite(now))throw fail('USAGE_FINISH_INVALID');
   const fields=['inputTokens','cachedTokens','outputTokens','reasoningTokens','searchCalls'];
   if(fields.some(k=>metrics[k]!=null&&(!Number.isSafeInteger(metrics[k])||metrics[k]<0||metrics[k]>1000000000))||metrics.estimatedUsd!=null&&(typeof metrics.estimatedUsd!=='number'||!Number.isFinite(metrics.estimatedUsd)||metrics.estimatedUsd<0))throw fail('USAGE_FINISH_INVALID');
   let begun=false;
   try{
    db.exec('BEGIN IMMEDIATE');begun=true;
    const row=db.prepare("UPDATE usage_events SET finished_at=?,outcome=?,input_tokens=?,cached_tokens=?,output_tokens=?,reasoning_tokens=?,search_calls=?,estimated_usd=? WHERE id=? AND outcome='pending' AND started_at<=? RETURNING id").get(now,outcome,...fields.map(k=>metrics[k]??null),metrics.estimatedUsd??null,attemptId,now);
    if(!row)throw fail('USAGE_FINISH_INVALID');
    db.prepare('DELETE FROM in_flight_requests WHERE attempt_id=?').run(attemptId);
    db.exec('COMMIT');begun=false;
   }catch(e){if(begun)try{db.exec('ROLLBACK')}catch{}if(e.code==='USAGE_FINISH_INVALID')throw e;throw fail('USAGE_LEDGER_UNAVAILABLE');}
  },
  status(env,now=Date.now()){
   const day=usageDay(now);
   return {day,zone:USAGE_ZONE,notFinancialCap:true,providers:Object.keys(definitions).map(provider=>{
    const limit=dailyLimit(provider,env),attempts=Number(db.prepare('SELECT attempts FROM daily_attempts WHERE day=? AND provider=?').get(day,provider)?.attempts??0);
    const activeWindow=provider==='openai'&&liveCalibration(env)?CALIBRATION_TIMEOUT_MS+60000:300000;
    return {provider,limit,attempts,remaining:Math.max(0,limit-attempts),operations:db.prepare('SELECT operation,attempts FROM operation_attempts WHERE day=? AND provider=? ORDER BY operation').all(day,provider),reportedUsage:db.prepare("SELECT operation,COUNT(*) AS trackedAttempts,SUM(CASE WHEN outcome='response' THEN 1 ELSE 0 END) AS responses,SUM(CASE WHEN outcome='failed' THEN 1 ELSE 0 END) AS failed,SUM(CASE WHEN outcome='pending' AND started_at>? THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN outcome='pending' AND started_at<=? THEN 1 ELSE 0 END) AS unresolved,SUM(input_tokens) AS inputTokens,SUM(cached_tokens) AS cachedTokens,SUM(output_tokens) AS outputTokens,SUM(reasoning_tokens) AS reasoningTokens,SUM(search_calls) AS reportedSearchCalls,COUNT(input_tokens) AS inputTokenReports,COUNT(output_tokens) AS outputTokenReports,COUNT(estimated_usd) AS pricedAttempts,SUM(estimated_usd) AS estimatedReportedUsageUsd FROM usage_events WHERE day=? AND provider=? GROUP BY operation ORDER BY operation").all(now-activeWindow,now-activeWindow,day,provider)};
   })};
  },
  close(){db.close();}
 };
}
// All built-in live provider calls use native fetch. An explicitly supplied
// test transport is not counted unless a test ledger is explicitly passed.
// Never expose the fetcher or ledger injection to an API client.
export function reserveProviderAttempt(provider,operation,{env=process.env,fetcher=fetch,ledger,now=Date.now()}={}){
 if(!ledger&&fetcher!==globalThis.fetch)return {status:'injected_transport_not_metered'};
 const limit=dailyLimit(provider,env);
 if(limit===0)throw fail('PROVIDER_DAILY_LIMIT_DISABLED');
 const owned=!ledger;
 const l=ledger??openUsageLedger(usagePath(env));
 try{return l.reserve(provider,operation,limit,now);}finally{if(owned)l.close();}
}
export function usageStatus(env=process.env,now=Date.now()){
 const l=openUsageLedger(usagePath(env));try{return l.status(env,now);}finally{l.close();}
}
