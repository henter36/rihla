import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {createLiveCalibrationTest} from './helpers/traveler-calibration.mjs';
import {editApi} from '../mobile/ui/visit-readback.cjs';

test('hotel transfer: after a lost edit receipt, read back the same trip without another approval',async t=>{
 const host=createLiveCalibrationTest('hotel-gap');
 t.after(()=>host.close());
 const base=await host.listen(),[owner]=host.accounts;
 let approvals=0;
 async function call(method,path,body){
  const response=await fetch(base+path,{method,headers:{
   Authorization:'Bearer '+owner.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();
  assert.ok(response.ok,'unexpected HTTP status '+response.status);
  if(path.endsWith('/reference-visit-edit/approve')){
   approvals++;
   throw new Error('lost receipt after commit');
  }
  return data;
 }
 const body=structuredClone(host.input);
 delete body.originCountry;
 await call('POST','/itineraries/jobs',body);
 const path='/itineraries/jobs/'+body.requestId;
 let job=await call('GET',path);
 for(let i=0;i<100&&job.status==='running';i++){
  await sleep(15);
  job=await call('GET',path);
 }
 assert.equal(job.status,'draft_ready');
 const draft=await call('GET','/itineraries/'+body.requestId);
 assert.equal(draft.canApprove,true);
 await call('POST','/itineraries/'+body.requestId+'/approve',
  {baseRevision:1,saveMode:'planning',acceptTentativeActivities:true});
 const [trip]=(await call('GET','/me/trips')).trips;
 const read=()=>call('GET','/trips/'+trip.id+'/model');
 const before=await read(),edit=editApi(call);
 const visit=before.journey.referencePlan.days[0].visits[0];
 const change=await edit.preview(before,visit.id,870);
 assert.deepEqual(change.impact.legs.map(l=>l.changed),[false,false]);
 assert.deepEqual(await read(),before);
 const saved=await edit.save(change);
 const expected=structuredClone(before);
 expected.revision++;
 expected.journey.referencePlan.days[0].visits[0].start=870;
 assert.deepEqual(saved,expected);
 assert.deepEqual(await edit.save(change),expected);
 assert.equal(approvals,1);
 assert.equal(host.generationCalls(),1);
});
