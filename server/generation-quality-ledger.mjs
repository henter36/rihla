// Counts only. The sample key is independent from account, trip and request IDs.
import {DatabaseSync} from 'node:sqlite';
import {isAbsolute,dirname} from 'node:path';
import {mkdirSync} from 'node:fs';
import {auditWindow,QUALITY_POLICY} from './quality-ledger.mjs';
export const GENERATION_QUALITY_RETENTION_DAYS=QUALITY_POLICY.retentionDays;
const DAY=86400000;
const fields=['routeReviewed','approved','approvalBlocked','scheduled','sourceScoped','corroborated','daylight','configured','notConfigured','invalid'];
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const validCount=n=>Number.isSafeInteger(n)&&n>=0;
function validate(sampleId,createdAt,counts,now){
 auditWindow('30d',now);
 if(!uuid(sampleId)||!validCount(createdAt)||createdAt>now||createdAt<=now-GENERATION_QUALITY_RETENTION_DAYS*DAY)throw Error('GENERATION_QUALITY_SAMPLE_INVALID');
 if(!counts||Object.keys(counts).length!==fields.length||!fields.every(k=>validCount(counts[k])))throw Error('GENERATION_QUALITY_COUNTS_INVALID');
 if(['routeReviewed','approved','approvalBlocked','configured','notConfigured','invalid'].some(k=>counts[k]>1)||counts.configured+counts.notConfigured+counts.invalid>1||counts.sourceScoped>counts.scheduled||counts.corroborated>counts.sourceScoped||counts.daylight>counts.scheduled)throw Error('GENERATION_QUALITY_COUNTS_INVALID');
}
export function openGenerationQualityLedger(path){
 if(path!==':memory:'&&(typeof path!=='string'||!isAbsolute(path)||path.includes('\0')))throw Error('GENERATION_QUALITY_PATH_INVALID');
 if(path!==':memory:'){mkdirSync(dirname(path),{recursive:true,mode:0o700});}
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS generation_quality_samples(sample_id TEXT PRIMARY KEY,created_at INTEGER NOT NULL,'+fields.map(k=>k+' INTEGER NOT NULL').join(',')+'); CREATE INDEX IF NOT EXISTS generation_quality_window ON generation_quality_samples(created_at)');
 }catch(e){db.close();throw e}
 const purge=db.prepare('DELETE FROM generation_quality_samples WHERE created_at<=?');
 const lookup=db.prepare('SELECT created_at FROM generation_quality_samples WHERE sample_id=?');
 const upsert=db.prepare('INSERT INTO generation_quality_samples(sample_id,created_at,'+fields.join(',')+') VALUES('+Array(fields.length+2).fill('?').join(',')+') ON CONFLICT(sample_id) DO UPDATE SET '+fields.map(k=>k+'=excluded.'+k).join(','));
 const select=db.prepare('SELECT COUNT(*) AS drafts,'+fields.map(k=>'COALESCE(SUM('+k+'),0) AS '+k).join(',')+' FROM generation_quality_samples WHERE created_at>? AND created_at<=?');
 function prune(now){purge.run(now-GENERATION_QUALITY_RETENTION_DAYS*DAY)}
 return {
  record(sampleId,createdAt,counts,now=Date.now()){
   validate(sampleId,createdAt,counts,now);db.exec('BEGIN IMMEDIATE');
   try{
    prune(now);
    const previous=lookup.get(sampleId);
    if(previous&&previous.created_at!==createdAt)throw Error('GENERATION_QUALITY_SAMPLE_CONFLICT');
    upsert.run(sampleId,createdAt,...fields.map(k=>counts[k]));db.exec('COMMIT');
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  summarize(range='7d',now=Date.now()){
   const {from,to}=auditWindow(range,now);prune(now);const s=select.get(from,to);
   return {range,generatedAt:new Date(now).toISOString(),drafts:s.drafts,routeReviewed:s.routeReviewed,approved:s.approved,approvalBlocked:s.approvalBlocked,activities:{scheduled:s.scheduled,sourceScoped:s.sourceScoped,corroborated:s.corroborated,daylight:s.daylight},sourceRegistry:{configured:s.configured,notConfigured:s.notConfigured,invalid:s.invalid}};
  },
  close(){db.close()}
 };
}
