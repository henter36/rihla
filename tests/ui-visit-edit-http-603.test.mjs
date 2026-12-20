// #603: actual web HTTP adapter + isolated whole-reference host + SQLite.
// This fixture never contacts a provider or executes a booking.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {createWholeReferenceFixtureServer} from '../server/reference-whole-device-fixture.mjs';
import {createApiSource} from '../mobile/ui/api-source.cjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const id=sample.input.requestId,job='/itineraries/jobs/'+id,draft='/itineraries/'+id;
const now=Date.parse('2026-12-18T12:00:00Z');

function request(){
 const day=sample.draft.journey.referencePlan.days[1],input=structuredClone(sample.input);
 delete input.originCountry;
 return {...input,travelers:{adults:2,children:0},planning:{zone:day.zone},activityPreferences:{interests:[]},
  fixedAppointments:[{date:day.date,title:'موعد محمي — اصطناعي',place:day.visits[0].place.name,start:900,duration:60}]};
}
async function ready(client){
 for(let attempt=0;attempt<150;attempt++){
  const state=await client.get(job);
  if(state.status==='draft_ready')return state;
  assert.equal(state.status,'running');
  await sleep(20);
 }
 assert.fail('synthetic draft did not complete');
}
async function setup(t){
 const host=createWholeReferenceFixtureServer({clock:()=>now});
 t.after(()=>host.close());
 const base=await host.listen();
 const health=await (await fetch(base+'/health')).json();
 assert.equal(health.providerResponses,'synthetic');
 assert.equal(health.referenceVisitEditVersion,1);
 const [{id:owner,token}]=host.accounts;
 const client=()=>createApiSource({base,token,health});
 const initial=client();
 await initial.acceptWholeJob(request());
 const {draftTripId}=await ready(initial);
 await initial.get(draft);
 await initial.post(draft+'/approve',{saveMode:'planning',baseRevision:1,acceptTentativeActivities:true});
 const {trips}=await initial.get('/me/trips');
 assert.equal(trips.length,1);
 const modelPath='/trips/'+draftTripId+'/model',before=await initial.get(modelPath);
 assert.equal(before.id,trips[0].id);
 assert.equal(before.revision,2);
 assert.equal(before.journey.referencePlan.days[1].visits[1].start,900);
 return {host,owner,client,health,base,token,before,modelPath};
}

function editClient({base,token,health},lost,traffic){
 let dropRead=lost;
 return createApiSource({base,token,health,fetcher:async(url,init)=>{
  const path=new URL(url).pathname;
  const response=await fetch(url,init);
  traffic.push([init.method,path,response.status]);
  if(lost&&path.endsWith('/reference-visit-edit/approve')){
   assert.equal(response.ok,true);
   await response.body.cancel();
   throw new Error('simulated lost approval response');
  }
  if(dropRead&&path.endsWith('/model')){
   dropRead=false;
   await response.body.cancel();
   throw new Error('simulated lost first saved-model read');
  }
  return response;
 }});
}

for(const lost of [false,true])test('whole visit edit survives a reopened client; lost responses='+lost,async t=>{
 const h=await setup(t),traffic=[],client=editClient(h,lost,traffic);
 const visit=h.before.journey.referencePlan.days[1].visits[0];
 assert.equal(visit.start,600);
 const preview=await client.visitEdit.preview(h.before,visit.id,720);
 assert.deepEqual(await h.client().get(h.modelPath),h.before);
 if(lost)await assert.rejects(client.visitEdit.save(preview),{offline:true});
 const saved=await client.visitEdit.save(preview);
 assert.ok(saved);
 assert.equal(saved.revision,3);
 assert.equal(saved.id,h.before.id);
 assert.deepEqual(saved.journey,preview.journey);
 const fresh=h.client(),{trips}=await fresh.get('/me/trips'),reopened=await fresh.get(h.modelPath);
 assert.equal(trips.length,1);
 assert.equal(trips[0].id,saved.id);
 assert.equal(trips[0].revision,saved.revision);
 assert.deepEqual(reopened,saved);
 assert.deepEqual(reopened.journey.travelSegments,h.before.journey.travelSegments);
 assert.deepEqual(reopened.journey.lodging,h.before.journey.lodging);
 const [changed,fixed]=reopened.journey.referencePlan.days[1].visits;
 assert.equal(changed.start,720);
 assert.deepEqual(fixed,h.before.journey.referencePlan.days[1].visits[1]);
 assert.equal(h.host.generationCalls(),1);
 assert.deepEqual(h.host.inspectOwner(h.owner),{attempts:1,drafts:0,trips:1});
 const root='/trips/'+saved.id+'/reference-visit-edit';
 assert.deepEqual(traffic.filter(([method])=>method==='POST').map(([,path])=>path),[root+'/preview',root+'/approve']);
 assert.equal(traffic.filter(([method,path])=>method==='GET'&&path===h.modelPath).length,lost?2:1);
 assert.equal(reopened.journey.bookingExecuted,false);
});
