import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {createTravelerCalibration} from './helpers/traveler-calibration.mjs';
import {createWholeReferenceOperatorServer} from '../server/reference-whole-device-fixture.mjs';
import {CALIBRATION_RUN,REHEARSAL,selectWholePilot} from '../server/reference-whole-pilot-selection.mjs';
import {runApprovedWholePilotFromWeb} from '../server/reference-whole-pilot-runner.mjs';

test('CAL-03 cannot select a live transport or use an earlier live approval',async()=>{
 const env={RIHLA_WHOLE_PILOT_RUN:CALIBRATION_RUN,RIHLA_PLAN_MODEL:'gpt-6.2-sol',OPENAI_API_KEY:'synthetic-only'};
 assert.throws(()=>selectWholePilot(env),{code:'PILOT_RUN_NOT_APPROVED'});
 env[REHEARSAL]=async()=>assert.fail('no dispatch');
 assert.throws(()=>selectWholePilot({...env,RIHLA_WHOLE_SOL_LIVE_WEB:'1'}),{code:'PILOT_RUN_NOT_APPROVED'});
 assert.throws(()=>createWholeReferenceOperatorServer({env}),{code:'REFERENCE_FIXTURE_INPUT_INVALID'});
 await assert.rejects(runApprovedWholePilotFromWeb(CALIBRATION_RUN,{env}),{code:'PILOT_RUN_NOT_APPROVED'});
});

async function ready(call,path,host){
 for(let i=0;i<100;i++){
  const job=await call(path);
  if(job.status==='draft_ready')return job;
  assert.equal(job.status,'running',JSON.stringify(host.pilotEvidence()));
  await sleep(15);
 }
 assert.fail('No draft');
}
test('CAL-03 uses operator claim, recovery and edit with one Madrid appointment',async t=>{
 const host=createTravelerCalibration();
 t.after(()=>host.close());
 const base=await host.listen(),[owner]=host.accounts;
 const call=async(path,body,status=200)=>{
  const response=await fetch(base+path,{method:body?'POST':'GET',headers:{
   Authorization:'Bearer '+owner.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data).slice(0,200));
  return data;
 };
 assert.equal((await call('/health')).providerResponses,'operator-pilot-test');
 assert.equal((await fetch(base+'/me/trips')).status,401);
 const {requestId}=await call('/itineraries/request-id');
 assert.equal(requestId,host.input.requestId);
 const jobs='/itineraries/jobs',status=jobs+'/'+requestId,draft='/itineraries/'+requestId;
 await call(status,undefined,404);
 const body=structuredClone(host.input);
 delete body.originCountry;
 await call(jobs,{...body,fixedAppointments:[]},400);
 assert.equal(host.generationCalls(),0);
 await call(jobs,body,202);
 const {draftTripId}=await ready(call,status,host);
 assert.equal(host.pilotEvidence().recordedTransport,'injected_test');
 assert.equal((await call(draft)).journey.referencePlan.days[1].date,'2027-01-23');
 await call(draft+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
 assert.equal((await call('/me/trips')).trips[0].id,draftTripId);
 const trip='/trips/'+draftTripId,edit=trip+'/reference-visit-edit/';
 const read=async()=>(await call(trip+'/model')).journey.referencePlan.days[1].visits;
 const [visit,fixed]=await read();
 assert.equal(visit.start,600);
 assert.equal(fixed.start,900);
 assert.equal(fixed.place.name,'متحف برادو');
 const command={baseRevision:2,activityId:visit.id,proposedStart:720};
 const {previewFingerprint}=await call(edit+'preview',command);
 await call(edit+'approve',{...command,previewFingerprint});
 const [moved,protectedVisit]=await read();
 assert.equal(moved.start,720);
 assert.deepEqual(protectedVisit,fixed);
 assert.equal((await call(status)).status,'saved');
 assert.equal(host.generationCalls(),1);
});
