// Project-wide, persistent daily attempt quotas for supported paid APIs.
// No request content, credentials, URLs, IPs or personal identifiers stored.
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname,isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
export const USAGE_ZONE='Asia/Riyadh';
const defaultPath=fileURLToPath(new URL('../.rihla-research/provider-usage.sqlite',import.meta.url));
const definitions=Object.freeze({
 places:{fixed:100,env:'RIHLA_PLACES_DAILY_LIMIT',operations:['text_search']},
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
export function openUsageLedger(path){
 if(typeof path!=='string'||!isAbsolute(path))throw fail('USAGE_DB_PATH_INVALID');
 let db;
 try{
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  db=new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS daily_attempts(day TEXT NOT NULL,provider TEXT NOT NULL,attempts INTEGER NOT NULL CHECK(attempts>=0),PRIMARY KEY(day,provider)); CREATE TABLE IF NOT EXISTS operation_attempts(day TEXT NOT NULL,provider TEXT NOT NULL,operation TEXT NOT NULL,attempts INTEGER NOT NULL CHECK(attempts>=0),PRIMARY KEY(day,provider,operation));');
 }catch{try{db?.close()}catch{}throw fail('USAGE_LEDGER_UNAVAILABLE');}
 return {
  reserve(provider,operation,limit,now=Date.now()){
   if(!Object.hasOwn(definitions,provider)||!definitions[provider].operations.includes(operation))throw fail('USAGE_OPERATION_INVALID');
   if(!Number.isSafeInteger(limit)||limit<0||limit>1000000||definitions[provider].fixed!==null&&limit>definitions[provider].fixed)throw fail('USAGE_LIMIT_INVALID');
   if(limit===0)throw fail('PROVIDER_DAILY_LIMIT_DISABLED');
   const day=usageDay(now);let begun=false;
   try{
    db.exec('BEGIN IMMEDIATE');begun=true;
    const row=db.prepare('INSERT INTO daily_attempts(day,provider,attempts) VALUES(?,?,1) ON CONFLICT(day,provider) DO UPDATE SET attempts=attempts+1 WHERE attempts<? RETURNING attempts').get(day,provider,limit);
    if(!row){db.exec('ROLLBACK');begun=false;throw fail('PROVIDER_DAILY_LIMIT_REACHED');}
    db.prepare('INSERT INTO operation_attempts(day,provider,operation,attempts) VALUES(?,?,?,1) ON CONFLICT(day,provider,operation) DO UPDATE SET attempts=attempts+1').run(day,provider,operation);
    db.exec('COMMIT');begun=false;
    return {day,provider,operation,attempts:Number(row.attempts),limit};
   }catch(e){if(begun){try{db.exec('ROLLBACK')}catch{}}if(e.code==='PROVIDER_DAILY_LIMIT_REACHED')throw e;throw fail('USAGE_LEDGER_UNAVAILABLE');}
  },
  status(env,now=Date.now()){
   const day=usageDay(now);
   return {day,zone:USAGE_ZONE,notFinancialCap:true,providers:Object.keys(definitions).map(provider=>{
    const limit=dailyLimit(provider,env),attempts=Number(db.prepare('SELECT attempts FROM daily_attempts WHERE day=? AND provider=?').get(day,provider)?.attempts??0);
    return {provider,limit,attempts,remaining:Math.max(0,limit-attempts),operations:db.prepare('SELECT operation,attempts FROM operation_attempts WHERE day=? AND provider=? ORDER BY operation').all(day,provider)};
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
