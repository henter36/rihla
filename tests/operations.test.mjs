import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOperations,httpOperation,classifyFailure,traceContext,observeProvider,OBS_POLICY} from '../server/operations.mjs';
import {createServer} from '../server/index.mjs';
const now=Date.parse('2027-01-02T10:00:00Z');
function fixture(t){const dir=mkdtempSync(join(tmpdir(),'rihla-ops-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return openOperations(join(dir,'ops.sqlite'))}
const sample=(traceId=randomUUID(),extra={})=>({traceId,operation:'route_preview',outcome:'failed',category:'provider_failure',durationMs:100,...extra});
test('operation templates never include private IDs or arbitrary routes',()=>{assert.equal(httpOperation('POST','/trips/secret-user/proposals/secret-proposal/approve'),'approve_edit');assert.equal(httpOperation('POST','/trips/secret-user/bookings'),'import_booking');assert.equal(httpOperation('GET','/secret-email@example.org'),'unknown')});
test('failure taxonomy distinguishes provider, evidence, limits and internal error',()=>{assert.equal(classifyFailure('PROVIDER_ERROR').category,'provider_failure');assert.equal(classifyFailure('UNSOURCED_RESULT').category,'provider_evidence');assert.equal(classifyFailure('PROVIDER_DAILY_LIMIT_REACHED').outcome,'blocked');assert.equal(classifyFailure('arbitrary-private-message').category,'internal');assert.equal(classifyFailure('REQUEST_FAILED',422).category,'invalid_request')});
test('retains only allowed fields and reports p95, success rate and trace',t=>{const db=fixture(t),id=randomUUID();try{db.record(sample(id,{authorization:'secret-token',body:'secret-body',message:'secret-mail'}),now);db.record(sample(id,{outcome:'success',category:'ok',durationMs:10}),now+1);const r=db.summary({now:now+2,traceId:id});assert.equal(r.metrics[0].total,2);assert.equal(r.metrics[0].successRate,.5);assert.equal(r.metrics[0].p95Ms,100);assert.equal(r.trace.length,2);assert.ok(!JSON.stringify(r).includes('secret'));assert.throws(()=>db.record(sample(id,{operation:'secret-email@example.org'}),now),{code:'OBS_EVENT_INVALID'})}finally{db.close()}});
test('three failures within window create one alert, cooldown prevents repeats',t=>{const db=fixture(t);try{for(let i=0;i<6;i++)db.record(sample(),now+i*1000);let r=db.summary({now:now+6000});assert.equal(r.alerts.length,1);assert.equal(r.alerts[0].count,3);assert.ok(r.alerts[0].nextStep);for(let i=0;i<3;i++)db.record(sample(),now+3600001+i*1000);r=db.summary({now:now+3610000});assert.equal(r.alerts.length,2)}finally{db.close()}});
test('quota blocks and sparse failures do not trigger outage alert',t=>{const db=fixture(t);try{for(let i=0;i<4;i++)db.record(sample(randomUUID(),{outcome:'blocked',category:'quota'}),now+i);for(let i=0;i<3;i++)db.record(sample(),now+i*660000);assert.equal(db.summary({now:now+1400000}).alerts.length,0)}finally{db.close()}});
test('retention enforced when recording or reading',t=>{const db=fixture(t);try{const id=randomUUID();db.record(sample(id),now);assert.equal(db.summary({now:now+(OBS_POLICY.retentionDays+1)*86400000,hours:336,traceId:id}).trace.length,0);assert.throws(()=>db.summary({hours:337}),{code:'OBS_QUERY_INVALID'})}finally{db.close()}});
test('nested provider call shares trace without storing response or message',async t=>{const db=fixture(t),id=randomUUID();try{await traceContext(db,id,async()=>{await observeProvider('routes','compute_route',{fetcher:async()=>{}},async()=>({private:'secret-result'}));await assert.rejects(observeProvider('routes','compute_route',{fetcher:async()=>{}},async()=>{throw Object.assign(Error('secret-provider'),{code:'PROVIDER_ERROR'})}))});const r=db.summary({traceId:id});assert.equal(r.trace.length,2);assert.equal(r.metrics[0].failed,1);assert.ok(!JSON.stringify(r).includes('secret'))}finally{db.close()}});
test('HTTP provider failure correlates trace; no private values or ops endpoint',async t=>{
 const db=fixture(t),token='synthetic-test-token-0001';
 const server=createServer({store:{list:()=>[]},observer:db,token,env:{GOOGLE_MAPS_API_KEY:'fake-key'},fetcher:async()=>{throw Error('private-provider-error')}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const root='http://127.0.0.1:'+server.address().port;
  const res=await fetch(root+'/routes/preview',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({originPlaceId:'privateOrigin',destinationPlaceId:'privateDestination',mode:'walk'})});
  assert.equal(res.status,502);const id=res.headers.get('x-rihla-trace-id');assert.ok(id);await res.json();
  const r=db.summary({traceId:id});assert.equal(r.trace.length,2);assert.ok(r.trace.some(x=>x.operation==='route_preview'&&x.category==='provider_failure'));assert.ok(r.trace.some(x=>x.operation==='provider_routes_compute_route'));assert.ok(!JSON.stringify(r).includes('private'));assert.ok(!JSON.stringify(r).includes(token));
  const denied=await fetch(root+'/ops',{headers:{Authorization:'Bearer '+token}});assert.equal(denied.status,404);await denied.json();
 }finally{await new Promise(resolve=>server.close(resolve));db.close()}
});
