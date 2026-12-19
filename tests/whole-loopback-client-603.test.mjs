// #603: existing client models + HTTP source + synthetic model transport +
// the real SQLite ledger. No live model, React rendering or production route.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {createWholeReferenceFixtureServer} from '../server/reference-whole-device-fixture.mjs';
import request from '../mobile/ui/trip-request-model.cjs';
import newTrip from '../mobile/ui/new-trip-model.cjs';
import {createApiSource} from '../mobile/ui/api-source.cjs';
import {jobOutcome} from '../mobile/ui/generation-job.cjs';
import reference from '../mobile/ui/reference-plan-view.cjs';
import {journeyRows} from '../mobile/ui/whole-journey.cjs';
import {recoverWholeSave} from '../mobile/ui/program-refresh.cjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const now=Date.parse('2026-12-18T12:00:00Z');

function tripForm(id){
 const {origin,destination,startDate,endDate,travelers}=sample.input;
 let req=request.newRequest({id,now});
 req=request.setPlaces(req,['مدريد','إشبيلية'],destination,'typed');
 req=request.setField(req,'when',{mode:'dates',start:startDate,end:endDate});
 // The test account already has an origin; the current v2 contract requires
 // one. No day anchor, lodging, local mode or zone is supplied by the traveler.
 const account={origin,...travelers};
 const converted=request.toNewTripForm(req,account,{...newTrip.initialForm(now),wholeJourney:true},newTrip.MAX_DAYS);
 assert.equal(converted.ok,true);
 assert.equal(converted.form.origin,origin);
 assert.equal(converted.form.destination,destination);
 return newTrip.buildRequest(converted.form,id,now);
}

async function waitForDraft(source,id){
 for(let i=0;i<50;i++){
  const status=await source.get('/itineraries/jobs/'+id);
  assert.equal(status.requestId,id);
  const outcome=jobOutcome(status,true);
  if(outcome.kind==='draft')return status;
  assert.equal(outcome.kind,'wait');
  await sleep(10);
 }
 assert.fail('fixture draft did not become ready');
}

function clientWithLostReplies({base,token,health,posts}){
 return createApiSource({base,token,health,fetcher:async(url,init)=>{
  assert.equal(new URL(url).origin,base);
  const response=await fetch(url,init);
  if(init.method!=='POST')return response;
  posts.push({path:new URL(url).pathname,status:response.status});
  assert.ok(response.ok);
  // The server completed the action; the client did not receive its body.
  await response.text();
  throw new Error('simulated connection loss after server response');
 }});
}

test('whole client request, lost replies, read-only recovery and saved journey agree over loopback HTTP',async t=>{
 const fixture=createWholeReferenceFixtureServer({clock:()=>now});
 t.after(()=>fixture.close());
 const base=await fixture.listen(),[owner]=fixture.accounts;
 const health=await (await fetch(base+'/health')).json();
 assert.equal(health.providerResponses,'synthetic');
 assert.equal(health.openaiConfigured,false);
 const posts=[];
 const source=clientWithLostReplies({base,token:owner.token,health,posts});
 const {requestId:id}=await source.get('/itineraries/request-id');
 const body=tripForm(id);
 assert.deepEqual(body.planning,{});
 assert.deepEqual(body.travelers,sample.input.travelers);
 assert.deepEqual(body.fixedAppointments,[]);
 assert.equal(body.origin,sample.input.origin);
 assert.equal(body.startDate,sample.input.startDate);
 assert.equal(body.endDate,sample.input.endDate);
 assert.equal(fixture.generationCalls(),0);

 await assert.rejects(source.acceptWholeJob(body),{offline:true});
 const ready=await waitForDraft(source,id);
 const draft=await source.get('/itineraries/'+id);
 assert.equal(draft.trip.id,ready.draftTripId);
 const preview=reference.fromDraft(draft);
 assert.equal(preview.canSave,true);
 assert.deepEqual(preview.journey,sample.draft.journey);

 const approve='/itineraries/'+id+'/approve';
 let failure;
 try{await source.post(approve,reference.saveBody(preview.revision,preview.draftOnly))}
 catch(error){failure=error}
 assert.equal(failure?.offline,true);
 // A fresh client (such as a reopened app) reads the same owner-bound result.
 const reopened=clientWithLostReplies({base,token:owner.token,health,posts});
 const receipt=await recoverWholeSave({
  jobStatus:requestId=>reopened.get('/itineraries/jobs/'+requestId),
  savedModel:tripId=>reopened.get('/trips/'+tripId+'/model')
 },id,draft,failure);
 assert.deepEqual(receipt,{id:draft.trip.id,revision:draft.trip.revision+1});
 const {trips}=await reopened.get('/me/trips');
 assert.equal(trips.length,1);
 assert.equal(trips[0].id,receipt.id);
 assert.equal(trips[0].revision,receipt.revision);
 const saved=reference.fromTripModel(await reopened.get('/trips/'+receipt.id+'/model'));
 assert.deepEqual(saved.journey,preview.journey);
 assert.deepEqual(reference.planView(saved.plan),reference.planView(preview.plan));
 for(const day of preview.plan.days){
  assert.deepEqual(journeyRows(saved.journey,day.id),journeyRows(preview.journey,day.id));
 }
 assert.equal(saved.journey.bookingExecuted,false);
 assert.deepEqual(posts,[{path:'/itineraries/jobs',status:202},{path:approve,status:201}]);
 assert.equal(fixture.generationCalls(),1);
 assert.deepEqual(fixture.inspectOwner(owner.id),{attempts:1,drafts:0,trips:1});
});
