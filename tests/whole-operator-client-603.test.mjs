// #603: integrate the dedicated operator host with the web client's actual
// request builder, HTTP adapter, recovery and view models. The only provider
// transport here is an injected response from the public contract example.
// No live network, browser rendering, production account or booking.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {createWholeReferenceOperatorServer} from '../server/reference-whole-device-fixture.mjs';
import {wholeReferencePilotCase} from '../server/reference-whole-pilot-report.mjs';
import {openUsageLedger} from '../server/provider-usage.mjs';
import newTrip from '../mobile/ui/new-trip-model.cjs';
import {createApiSource} from '../mobile/ui/api-source.cjs';
import {jobOutcome} from '../mobile/ui/generation-job.cjs';
import reference from '../mobile/ui/reference-plan-view.cjs';
import {journeyRows} from '../mobile/ui/whole-journey.cjs';
import {recoverWholeSave,matchesTrip} from '../mobile/ui/program-refresh.cjs';
import {sourceNote} from '../mobile/ui/unified-fixture-client.cjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const now=Date.parse('2026-12-19T12:00:00Z'),model='sample-model';
const uiBase='http://127.0.0.1:8788';

// The published journey is projected data. Reconstruct raw claims for the
// injected transport; never let the example's verification or booking flags
// stand in for provider evidence.
function rawClaims(value){
 if(Array.isArray(value))return value.map(item=>rawClaims(item));
 if(value===null||typeof value!=='object')return value;
 if(Object.hasOwn(value,'verification'))return {basis:value.basis,citations:[]};
 return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='fetchedAt').map(([key,item])=>[key,rawClaims(item)]));
}
function without(value,keys){
 return Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
}
function providerResponse(){
 const source=sample.draft.journey,proposal=['origin','bookingStatus','protectedBookingId'];
 const journey=without(source,['version','startDate','endDate','travelers','referencePlan','bookingExecuted']);
 journey.travelSegments=source.travelSegments.map(segment=>without(segment,proposal));
 journey.lodging=source.lodging.map(group=>({...without(group,['selection']),
  options:group.options.map(option=>without(option,[...proposal,'sourceIds']))}));
 const days=source.referencePlan.days.map(day=>({...day,
  visits:day.visits.map(visit=>without(visit,['readiness'])),
  legs:day.legs.map(leg=>without(leg,['cost','costEvidence','alternatives']))}));
 const claims=rawClaims({schemaVersion:3,result:'plan',days,question:null,journey});
 return {status:'completed',model,output:[
  {type:'web_search_call',status:'completed'},
  {type:'message',content:[{type:'output_text',text:JSON.stringify(claims)}]}]};
}
async function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-ui-operator-'));
 const env={RIHLA_REFERENCE_PILOT:'1',RIHLA_PLAN_MODEL:model,OPENAI_API_KEY:'synthetic-only',
  RIHLA_OPENAI_DAILY_LIMIT:'1',RIHLA_REFERENCE_PILOT_DIR:dir,RIHLA_USAGE_DB:join(dir,'usage.sqlite')};
 const ledger=openUsageLedger(env.RIHLA_USAGE_DB);
 let host,providerCalls=0;
 t.after(async()=>{await host?.close();ledger.close();rmSync(dir,{recursive:true,force:true})});
 host=createWholeReferenceOperatorServer({env,ledger,clock:()=>now,fetcher:async(url,init)=>{
  assert.equal(url,'https://api.openai.com/v1/responses');
  assert.equal(init.method,'POST');
  assert.equal(JSON.parse(init.body).model,model);
  providerCalls++;
  assert.equal(providerCalls,1);
  return {ok:true,json:async()=>providerResponse()};
 }});
 const actualBase=await host.listen();
 const health=await (await fetch(actualBase+'/health')).json();
 assert.equal(health.providerResponses,'operator-pilot-test');
 assert.equal(health.openaiConfigured,false);
 assert.match(sourceNote(health.providerResponses).text,/اصطناعي/);
 const [owner]=host.accounts,traffic=[];
 // Use an ephemeral loopback port for parallel tests while still exercising
 // the client's strict :8788 address validation. No request leaves loopback.
 const openClient=()=>createApiSource({base:uiBase,token:owner.token,health,fetcher:async(url,init)=>{
  const request=new URL(url);
  assert.equal(request.origin,uiBase);
  const res=await fetch(actualBase+request.pathname,{...init,redirect:'error'});
  traffic.push({method:init.method,path:request.pathname,status:res.status,
   input:init.body===undefined?null:JSON.parse(init.body)});
  if(init.method!=='POST'||!res.ok)return res;
  await res.text();
  throw new Error('simulated lost acknowledgement after completed action');
 }});
 return {host,owner,openClient,traffic,usage:()=>ledger.status(env).providers.find(row=>row.provider==='openai').attempts,providerCalls:()=>providerCalls};
}
function requestFor(id){
 const {origin,destination,startDate,travelers}=wholeReferencePilotCase().input;
 return newTrip.buildRequest({...newTrip.initialForm(now),wholeJourney:true,origin,destination,startDate,
  days:4,adults:travelers.adults,children:travelers.children},id,now);
}
async function waitForDraft(client,id){
 for(let i=0;i<100;i++){
  const state=await client.get('/itineraries/jobs/'+id);
  assert.equal(state.requestId,id);
  const outcome=jobOutcome(state,true);
  if(outcome.kind==='draft')return state;
  assert.equal(outcome.kind,'wait');
  await sleep(20);
 }
 assert.fail('injected operator draft did not become ready');
}
test('operator web client recovers its single generation and planning save over real loopback HTTP',async t=>{
 const h=await setup(t),client=h.openClient();
 assert.equal(client.operatorPilot,true);
 const {requestId:id}=await client.get('/itineraries/request-id');
 const body=requestFor(id);
 assert.equal(id,wholeReferencePilotCase().input.requestId);
 assert.deepEqual(body.planning,{});
 assert.deepEqual(body.fixedAppointments,[]);
 assert.deepEqual(body.activityPreferences,{interests:[]});
 assert.equal(h.providerCalls(),0);
 await assert.rejects(client.acceptWholeJob(body),{offline:true});
 const ready=await waitForDraft(h.openClient(),id);
 const resumed=h.openClient();
 // A fresh client reads the very same job when the user restarts the screen;
 // this calls GET only even though the original response was lost.
 assert.deepEqual(await resumed.acceptWholeJob(body),ready);
 const draft=await resumed.get('/itineraries/'+id);
 const preview=reference.fromDraft(draft);
 assert.equal(preview.canSave,true);
 assert.equal(draft.trip.id,ready.draftTripId);
 assert.deepEqual(preview.journey,sample.draft.journey);
 const rows=preview.plan.days.map(day=>journeyRows(preview.journey,day.id));
 assert.equal(rows.length,4);
 assert.ok(rows[0].some(row=>row.title.includes('طيران')));
 assert.ok(rows[3].some(row=>row.title.includes('طيران')));
 assert.ok(rows[0].some(row=>row.title==='خيارات المبيت لهذه الليلة'&&row.lines.length>1));
 assert.ok(rows[2].some(row=>row.lines.some(line=>line.startsWith('بديل ·'))));
 const approve='/itineraries/'+id+'/approve';
 let failure;
 try{await resumed.post(approve,reference.saveBody(preview.revision,preview.draftOnly))}
 catch(error){failure=error}
 assert.equal(failure?.offline,true);
 const reopened=h.openClient();
 const receipt=await recoverWholeSave({
  jobStatus:requestId=>reopened.get('/itineraries/jobs/'+requestId),
  savedModel:tripId=>reopened.get('/trips/'+tripId+'/model')
 },id,draft,failure);
 assert.deepEqual(receipt,{id:draft.trip.id,revision:draft.trip.revision+1});
 const {trips}=await reopened.get('/me/trips');
 assert.equal(trips.length,1);
 assert.equal(trips[0].id,receipt.id);
 assert.equal(trips[0].revision,receipt.revision);
 const savedModel=await reopened.get('/trips/'+receipt.id+'/model');
 assert.equal(matchesTrip(savedModel,receipt.id,null,receipt.revision,preview.journey),true);
 const saved=reference.fromTripModel(savedModel);
 assert.deepEqual(saved.journey,preview.journey);
 assert.deepEqual(saved.plan,preview.plan);
 assert.deepEqual(saved.plan.days.map(day=>journeyRows(saved.journey,day.id)),rows);
 assert.equal(saved.journey.bookingExecuted,false);
 const writes=h.traffic.filter(row=>row.method==='POST');
 assert.deepEqual(writes.map(row=>[row.path,row.status]),[['/itineraries/jobs',202],[approve,201]]);
 assert.ok(!Object.hasOwn(writes[0].input,'activityPreferences'));
 assert.deepEqual(writes[0].input.planning,{});
 assert.deepEqual(writes[0].input.travelers,wholeReferencePilotCase().input.travelers);
 assert.equal(h.providerCalls(),1);
 assert.equal(h.usage(),1);
 assert.deepEqual(h.host.inspectOwner(h.owner.id),{attempts:1,drafts:0,trips:1});
 const evidence=h.host.pilotEvidence();
 assert.equal(evidence.source,'new_response');
 assert.equal(evidence.recordedModel,model);
 assert.equal(evidence.reportedModel,model);
 assert.equal(evidence.recordedTransport,'injected_test');
 assert.equal(evidence.providerExecutionVerified,false);
 assert.equal(evidence.bookingExecuted,false);
});
