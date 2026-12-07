import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {normalizeGeneration,assembleItinerary} from '../server/itinerary-planner.mjs';
import {readGenerationStatus} from '../server/generation-job-status.mjs';

const requestId='11111111-1111-4111-8111-111111111111',tripId='22222222-2222-4222-8222-222222222222';
const now=Date.parse('2027-01-01T00:00:00Z'),date='2027-01-02';
function draftFixture(){
 const input=normalizeGeneration({requestId,destination:'City',startDate:date,endDate:date,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true},{now});
 const records=[];
 return {preview:assembleItinerary(input,{activities:records},{id:tripId}),records,discoveryInput:input.discoveryInput,preferences:input.preferences,fixedCandidateIds:[],alternatives:[],approved:false};
}
test('status is owner scoped, survives restart and does not claim active or complete without proof',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-job-status-')),path=join(dir,'db.sqlite');
 let at=now,a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at});
 const b=openOwnedStore(path,{ownerId:'owner_B',clock:()=>at});
 try{
  assert.equal(readGenerationStatus(a,requestId),null);
  a.claimGenerationJob(requestId,'normalized fixture');
  assert.deepEqual(readGenerationStatus(a,requestId),{requestId,status:'unknown_outcome'});
  assert.equal(readGenerationStatus(b,requestId),null);
  a.close();a=null;
  a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at});
  assert.deepEqual(readGenerationStatus(a,requestId),{requestId,status:'unknown_outcome'});
  a.completeGenerationJob(requestId,{tripId,revision:1,expiresAt:now+1800000,draft:draftFixture()});
  assert.deepEqual(readGenerationStatus(a,requestId),{requestId,status:'draft_ready',draftTripId:tripId,draftRevision:1,expiresAt:new Date(now+1800000).toISOString()});
  assert.equal(readGenerationStatus(b,requestId),null);
  at=now+1800000;
  assert.deepEqual(readGenerationStatus(a,requestId),{requestId,status:'unavailable'});
  assert.equal(a.claimGenerationJob(requestId,'normalized fixture').created,false);
 }finally{a?.close();b.close();rmSync(dir,{recursive:true,force:true})}
});
test('a saved result must exist and unknown failures never assert a provider outcome',()=>{
 const status=(job,trip=null)=>readGenerationStatus({readGenerationJob:()=>job,get:()=>trip,readGenerationDraft:()=>null},requestId);
 assert.deepEqual(status({status:'blocked'}),{requestId,status:'unknown_outcome'});
 assert.deepEqual(status({status:'saved'}),{requestId,status:'unavailable'});
 assert.deepEqual(status({status:'saved',savedTripId:tripId}),{requestId,status:'unavailable'});
 assert.deepEqual(status({status:'saved',savedTripId:tripId},{id:tripId}),{requestId,status:'saved',savedTripId:tripId});
 assert.deepEqual(status({status:'draft_ready',draftTripId:tripId}),{requestId,status:'unavailable'});
});
