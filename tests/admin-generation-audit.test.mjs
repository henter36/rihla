import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {openStore} from '../server/store.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {openGenerationQualityLedger,GENERATION_QUALITY_RETENTION_DAYS} from '../server/generation-quality-ledger.mjs';
import {createGenerationAuditService} from '../server/generation-admin-audit.mjs';
import {createAdminFixture} from '../server/admin-fixture.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
const initial=Date.parse('2027-01-01T00:00:00Z'),date='2027-01-02',DAY=86400000;
const raw={requestId:'11111111-1111-4111-8111-111111111111',destination:'Synthetic City',startDate:date,endDate:date,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},consent:true};
const record={id:'park',name:'Private park title',place:'Private place',status:'tentative_review_window',planningVisitMinutes:45,planningWindows:{[date]:{start:'10:00',end:'16:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[]};
test('staff sees real generated numeric audit, traveler sees only brief note, and aggregate counts do not duplicate',async t=>{
 let now=initial;const clock=()=>now,ledger=openGenerationQualityLedger(':memory:'),service=createGenerationAuditService({ledger,clock}),store=openStore(':memory:');
 const f=createAdminFixture({clock,generationAudit:service});f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 t.after(async()=>{await new Promise(r=>f.server.close(r));store.close();ledger.close()});
 const g=createItineraryGeneration({store,clock,generationAudit:service,researcher:async()=>({activities:[record],preview:{trip:{days:[]}},sourceRegistryStatus:'not_configured'}),route:async()=>({status:'provider_response',source:'Google Maps',durationMinutes:5})});
 const draft=await g.generate(raw),path='/admin/itineraries/'+draft.trip.id+'/audit';
 const req=async(name,path,status=200,method='GET')=>{
  const response=await fetch('http://127.0.0.1:'+f.server.address().port+path,{method,headers:name?{Authorization:'Bearer '+f.accounts[name].token}:{}});
  assert.equal(response.status,status,path);assert.equal(response.headers.get('cache-control'),'no-store');return response.json();
 };
 assert.equal(draft.audit,undefined);assert.ok(!draft.note.includes('سجل المصادر'));
 await req(null,path,401);await req('owner',path,403);await req('approver',path,403);
 const a=await req('metricsReader',path);assertCurrentResponse('readGenerationAudit',200,a);assert.equal(a.routeReadiness,null);assert.equal(a.scheduleGate.reviewed,1);assert.ok(!JSON.stringify(a).includes('Private'));assert.equal(a.itineraryId,draft.trip.id);
 const q=()=>req('metricsReader','/admin/generation-quality?range=1d');
 assertCurrentResponse('readGenerationQuality',200,await q());assert.equal((await q()).drafts,1);
 await g.generate(raw);assert.equal((await q()).drafts,1);
 const selection=g.template(raw.requestId);delete selection.canApprove;
 for(const d of selection.days){for(const s of d.stops){s.placeId=s.id.replaceAll('$','_').replaceAll(':','_');s.confirmed=true;}}
 const reviewed=await g.review(raw.requestId,selection);assert.equal(reviewed.canApprove,true);assert.equal(reviewed.audit,undefined);assert.equal((await req('metricsReader',path)).routeReadiness.reviewed,1);
 assert.equal((await q()).routeReviewed,1);
 g.approve(raw.requestId,{reviewId:reviewed.reviewId,acceptTentativeActivities:true});
 assert.equal((await q()).approved,1);assert.equal((await q()).drafts,1);
 await req('metricsReader','/admin/generation-quality?range=7d&range=1d',400);
 await req('metricsReader',path,405,'POST');await req('metricsReader','/admin/itineraries/'+raw.requestId+'/audit',404);
 f.removeRole('metricsReader');await req('metricsReader',path,403);
 now+=31*60000;await req('combined',path,404);assert.equal((await req('combined','/admin/generation-quality')).approved,1);
});
test('ledger overwrites a cohort, honors rolling windows and retention; unavailable telemetry is not zero',()=>{
 const ledger=openGenerationQualityLedger(':memory:'),key=randomUUID(),counts={routeReviewed:0,approved:0,approvalBlocked:1,scheduled:2,sourceScoped:1,corroborated:0,daylight:0,configured:1,notConfigured:0,invalid:0};
 try{
  ledger.record(key,initial,counts,initial);
  ledger.record(key,initial,{...counts,approvalBlocked:0,routeReviewed:1},initial+1);
  assert.equal(ledger.summarize('1d',initial+1).drafts,1);assert.equal(ledger.summarize('1d',initial+1).approvalBlocked,0);
  assert.equal(ledger.summarize('1d',initial+DAY).drafts,0);assert.equal(ledger.summarize('7d',initial+DAY).drafts,1);
  ledger.summarize('30d',initial+GENERATION_QUALITY_RETENTION_DAYS*DAY);
  assert.equal(ledger.summarize('30d',initial+1).drafts,0);
  const service=createGenerationAuditService({ledger,clock:()=>initial});service.measurementFailed();assert.throws(()=>service.quality('7d'),/UNAVAILABLE/);
 }finally{ledger.close()}
});

test('expired route evidence is removed while the draft remains readable; numeric projection excludes injected content',()=>{
 let now=initial;
 const ledger=openGenerationQualityLedger(':memory:'),service=createGenerationAuditService({ledger,clock:()=>now}),itineraryId=randomUUID(),sampleId=randomUUID();
 const audit={itineraryId,revision:1,expiresAt:new Date(initial+30*60000).toISOString(),sourceRegistry:{status:'configured',registered:2,consulted:1,private:'private source'},daylight:1,scheduleGate:{reviewed:2,issues:0,travelerSupplied:0},sourceReadiness:{total:2,scoped:1,corroborated:0},routeReadiness:{reviewed:2,scheduled:2},entranceRoute:{matched:1,total:1},private:'private itinerary'};
 try{
  service.publish({sampleId,createdAt:initial,audit,reviewed:true,routeExpiresAt:initial+60000});
  const before=service.read(itineraryId);
  assert.equal(before.routeReadiness.reviewed,2);
  assert.ok(!JSON.stringify(before).includes('private'));
  now+=60000;
  const after=service.read(itineraryId);
  assert.equal(after.routeReadiness,null);assert.equal(after.entranceRoute,null);assert.equal(after.revision,1);
  assert.equal(service.quality('1d').routeReviewed,1);
  now=initial+30*60000;
  assert.equal(service.read(itineraryId),null);
 }finally{ledger.close()}
});
