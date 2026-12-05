import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {once} from 'node:events';
import {openQualityLedger} from '../server/quality-ledger.mjs';
import {readAdminMetrics,createAdminMetricsHandler} from '../server/admin-metrics-http.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
const now=Date.parse('2027-01-03T12:00:00Z'),DAY=86400000;
const checked=(result,source='organizer_record',cause=null)=>({result,source,dossierRef:randomUUID(),cause});
function sample(reviewedAt=now){
 return {sampleId:randomUUID(),reviewedAt,checks:{closed:checked('pass'),wrong_hours:checked('pass'),impossible_transfer:checked('pass','route_review'),nonexistent_place:checked('pass','official_registry')}};
}
const noUsage=()=>({providers:[]});
test('complete stop denominator, multiple errors counted once, unknowns separate, exact window and deduplication',()=>{
 const l=openQualityLedger(':memory:');
 try{
  const bad=sample();bad.checks.closed=checked('fail','organizer_record','source_stale');bad.checks.wrong_hours=checked('fail','onsite_audit','extraction_failed');
  const incomplete=sample();incomplete.checks.nonexistent_place={result:'unknown',source:null,dossierRef:null,cause:'source_unreachable'};
  const good=sample(),old=sample(now-7*DAY);
  for(const s of [bad,incomplete,good,old]){assert.equal(l.record(s,now).inserted,true)}
  assert.equal(l.record(bad,now).inserted,false);
  assert.throws(()=>l.record({...bad,reviewedAt:now-1},now),{code:'QUALITY_SAMPLE_CONFLICT'});
  const r=l.summarize('7d',now);
  assert.equal(r.metric.value,50);assert.equal(r.metric.sampleSize,2);
  assert.deepEqual(r.coverage,{auditedStops:3,completeStops:2,incompleteStops:1,affectedCompleteStops:1,errorsByCategory:{closed:1,wrong_hours:1,impossible_transfer:0,nonexistent_place:0},unknownByCategory:{closed:0,wrong_hours:0,impossible_transfer:0,nonexistent_place:1},rootCauses:{source_missing:0,source_unreachable:1,source_stale:1,extraction_failed:1,identity_mismatch:0,planning_conflict:0,provider_failure:0,other:0,undetermined:0}});
  assert.equal(l.summarize('30d',now).metric.sampleSize,3);
 }finally{l.close()}
});
test('no evidence never becomes zero, invalid provenance and private fields rejected, persistence and expiry',()=>{
 const dir=mkdtempSync(join(tmpdir(),'quality-audit-')),path=join(dir,'quality.sqlite');
 let l=openQualityLedger(path);
 try{
  assert.equal(l.summarize('1d',now).metric,null);
  const s=sample();assert.throws(()=>l.record({...s,tripId:'private'},now),{code:'QUALITY_SAMPLE_INVALID'});
  const bad=structuredClone(s);bad.checks.impossible_transfer.source='organizer_record';
  assert.throws(()=>l.record(bad,now),{code:'QUALITY_CHECK_INVALID'});
  assert.throws(()=>l.record(sample(now+1),now),{code:'QUALITY_SAMPLE_INVALID'});
  l.record(s,now);l.close();l=openQualityLedger(path);
  assert.equal(l.summarize('1d',now).metric.value,0);
  assert.equal(l.purge(now+36*DAY),1);assert.equal(l.summarize('30d',now+36*DAY).metric,null);
 }finally{l.close();rmSync(dir,{recursive:true,force:true})}
});
test('usage quota alerts reuse counts, never invent a monetary metric',()=>{
 const r=readAdminMetrics({now,readUsage:()=>({providers:[{provider:'places',limit:100,attempts:80},{provider:'routes',limit:100,attempts:100},{provider:'openai',limit:0,attempts:0}]})});
 assert.deepEqual(r.alerts.map(a=>a.kind),['quota_near_limit','quota_exhausted']);
 assert.ok(Object.values(r.metrics).every(x=>x===null));assert.equal(r.qualityAudit,null);
 const unavailable=readAdminMetrics({now,readUsage:()=>{throw Error('private credential')}});
 assert.equal(unavailable.alerts[0].kind,'usage_measurement_unavailable');
 assert.ok(!JSON.stringify(unavailable).includes('private credential'));
});
test('only explicit staff metrics role may read HTTP, no write or role spoofing',async t=>{
 const l=openQualityLedger(':memory:');l.record(sample(),now);
 const roles=new Map([['staff',['metrics_read']],['editor',['library_editor']],['traveler',[]]]);
 const resolvePrincipal=req=>{
  const id=req.headers.authorization?.slice(7);
  return roles.has(id)?{id,roles:roles.get(id)}:null;
 };
 const server=http.createServer(createAdminMetricsHandler({resolvePrincipal,qualityLedger:l,readUsage:noUsage,clock:()=>now}));
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{await new Promise(r=>server.close(r));l.close()});
 const url='http://127.0.0.1:'+server.address().port+'/admin/metrics';
 const request=(id,suffix='',method='GET',extra={})=>fetch(url+suffix,{method,headers:{...(id?{Authorization:'Bearer '+id}:{}),...extra}});
 assert.equal((await request(null)).status,401);
 assert.equal((await request('editor','', 'GET',{'X-Role':'metrics_read'})).status,403);
 assert.equal((await request('traveler')).status,403);
 assert.equal((await request('staff','?range=1d&range=7d')).status,400);
 assert.equal((await request('staff','?range=bad')).status,400);
 assert.equal((await request('staff','','POST')).status,405);
 assert.equal((await request('staff','','GET',{'Sec-Fetch-Site':'cross-site'})).status,403);
 const r=await request('staff','?range=1d');assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
 const body=await r.json();assertCurrentResponse('readAdminMetrics',200,body);assert.equal(body.metrics.errorsPer100Stops.value,0);
 assert.ok(!JSON.stringify(body).includes('dossierRef'));
 roles.set('staff',[]);assert.equal((await request('staff')).status,403);
});
