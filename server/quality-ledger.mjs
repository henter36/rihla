// Trusted, offline stop audits. No traveler, trip, place or source URLs stored.
import {DatabaseSync} from 'node:sqlite';
import {isAbsolute,dirname} from 'node:path';
import {mkdirSync} from 'node:fs';
export const QUALITY_POLICY=Object.freeze({retentionDays:35,maxRows:100000,version:1});
const DAY=86400000;
const categories=Object.freeze({
 closed:['organizer_record','onsite_audit'],
 wrong_hours:['organizer_record','onsite_audit'],
 impossible_transfer:['route_review','onsite_audit'],
 nonexistent_place:['organizer_record','onsite_audit','official_registry']
});
const causes=['source_missing','source_unreachable','source_stale','extraction_failed','identity_mismatch','planning_conflict','provider_failure','other','undetermined'];
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const only=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const fail=code=>Object.assign(Error(code),{code});
const ranges=Object.freeze({'1d':1,'7d':7,'30d':30});
export function auditWindow(range,now){
 if(!Object.hasOwn(ranges,range)||!Number.isSafeInteger(now)||now<0){throw fail('QUALITY_WINDOW_INVALID')}
 return {from:now-ranges[range]*DAY,to:now};
}
function normalize(sample,now){
 if(!only(sample,['sampleId','reviewedAt','checks'])||!uuid(sample.sampleId)||!Number.isSafeInteger(sample.reviewedAt)||sample.reviewedAt>now||sample.reviewedAt<=now-QUALITY_POLICY.retentionDays*DAY||!only(sample.checks,Object.keys(categories))){
  throw fail('QUALITY_SAMPLE_INVALID');
 }
 const checks={};
 for(const [key,sources] of Object.entries(categories)){
  const c=sample.checks[key];
  if(!only(c,['result','source','dossierRef','cause'])||!['pass','fail','unknown'].includes(c.result)){
   throw fail('QUALITY_CHECK_INVALID');
  }
  if(c.result==='unknown'){
   if(c.source!==null||c.dossierRef!==null||!causes.includes(c.cause)){throw fail('QUALITY_CHECK_INVALID')}
  }else{
   if(!sources.includes(c.source)||!uuid(c.dossierRef)||!(c.result==='pass'?c.cause===null:causes.includes(c.cause))){throw fail('QUALITY_CHECK_INVALID')}
  }
  checks[key]={result:c.result,source:c.source,dossierRef:c.dossierRef,cause:c.cause};
 }
 return {sampleId:sample.sampleId,reviewedAt:sample.reviewedAt,checks};
}
function summaryRows(rows,from,to){
 const errors=Object.fromEntries(Object.keys(categories).map(k=>[k,0]));
 const unknowns={...errors},rootCauses=Object.fromEntries(causes.map(k=>[k,0]));
 let complete=0,affected=0,partial=0;
 for(const r of rows){
  const checks=JSON.parse(r.checks),values=Object.values(checks);
  if(values.some(c=>c.result==='unknown')){partial++}
  else{
   complete++;
   if(values.some(c=>c.result==='fail')){affected++}
  }
  for(const [key,c] of Object.entries(checks)){
   if(c.result==='fail'){errors[key]++}
   if(c.result==='unknown'){unknowns[key]++}
   if(c.cause!==null){rootCauses[c.cause]++}
  }
 }
 const metric=complete?{value:Math.round(10000*affected/complete)/100,target:null,sampleSize:complete,source:'operator_reviewed_complete_stop_audit_v1',windowStart:new Date(from).toISOString(),windowEnd:new Date(to).toISOString()}:null;
 return {metric,coverage:{auditedStops:rows.length,completeStops:complete,incompleteStops:partial,affectedCompleteStops:affected,errorsByCategory:errors,unknownByCategory:unknowns,rootCauses}};
}
export function openQualityLedger(path){
 if(path!==':memory:'&&(typeof path!=='string'||!isAbsolute(path)||path.includes('\0'))){throw fail('QUALITY_PATH_INVALID')}
 if(path!==':memory:'){mkdirSync(dirname(path),{recursive:true,mode:0o700})}
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS quality_stop_audits(id TEXT PRIMARY KEY,reviewed_at INTEGER NOT NULL,checks TEXT NOT NULL); CREATE INDEX IF NOT EXISTS quality_audit_window ON quality_stop_audits(reviewed_at)');
 }catch(e){db.close();throw e}
 const lookup=db.prepare('SELECT reviewed_at,checks FROM quality_stop_audits WHERE id=?');
 const insert=db.prepare('INSERT INTO quality_stop_audits(id,reviewed_at,checks) VALUES(?,?,?)');
 const purge=db.prepare('DELETE FROM quality_stop_audits WHERE reviewed_at<=?');
 function record(sample,now=Date.now()){
  auditWindow('30d',now);
  const s=normalize(sample,now),body=JSON.stringify(s.checks);
  db.exec('BEGIN IMMEDIATE');
  try{
   purge.run(now-QUALITY_POLICY.retentionDays*DAY);
   const prior=lookup.get(s.sampleId);
   if(prior){
    if(prior.reviewed_at!==s.reviewedAt||prior.checks!==body){throw fail('QUALITY_SAMPLE_CONFLICT')}
    db.exec('COMMIT');return {inserted:false};
   }
   if(Number(db.prepare('SELECT COUNT(*) AS n FROM quality_stop_audits').get().n)>=QUALITY_POLICY.maxRows){
    throw fail('QUALITY_CAPACITY');
   }
   insert.run(s.sampleId,s.reviewedAt,body);
   db.exec('COMMIT');
   return {inserted:true};
  }catch(e){
   db.exec('ROLLBACK');
   throw e;
  }
 }
 return {
  record,
  summarize(range,now=Date.now()){
   const {from,to}=auditWindow(range,now);
   const rows=db.prepare('SELECT checks FROM quality_stop_audits WHERE reviewed_at>? AND reviewed_at<=?').all(from,to);
   return summaryRows(rows,from,to);
  },
  purge(now=Date.now()){auditWindow('30d',now);return purge.run(now-QUALITY_POLICY.retentionDays*DAY).changes},
  close(){db.close()}
 };
}
