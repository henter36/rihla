import test from 'node:test';
import assert from 'node:assert/strict';
import {openTravelerTest} from '../mobile/ui/traveler-test-session.cjs';
import {createApiSource} from '../mobile/ui/api-source.cjs';
import {REQUEST} from '../mobile/ui/traveler-calibration.cjs';

const input={requestId:REQUEST,origin:'الرياض',destination:'مدريد وإشبيلية',
 startDate:'2027-01-22',endDate:'2027-01-25',travelers:{adults:2,children:0},
 activityPreferences:{interests:[]},planning:{zone:'Europe/Madrid'},consent:true,
 fixedAppointments:[{date:'2027-01-23',start:900,duration:60,title:'موعد محمي — معايرة',place:'متحف برادو'}]};
const job='/itineraries/jobs/'+REQUEST;
function fixture(change={},id=REQUEST){
 const base='http://127.0.0.1:8788',token='rihla-fixture-'+'a'.repeat(64);
 const health={mode:'whole-reference-operator-pilot',providerResponses:'operator-pilot-test',fixture:true,
  openaiConfigured:false,mapsConfigured:false,bookingChanges:false,database:'temporary_sqlite',
  generationStrategy:'reference_model',referenceWholeJourneyVersion:2,referenceVisitEditVersion:1,...change};
 const calls=[];
 const host={location:{origin:base},takeTravelerSession(){calls.push('session');return token},
  async fetch(url,init){
   const path=new URL(url).pathname;
   calls.push((init.method??'GET')+' '+path);
   assert.equal(init.redirect,'error');
   if(path==='/health')return Response.json(health);
   assert.equal(init.headers.Authorization,'Bearer '+token);
   if(path==='/me/trips')return Response.json({trips:[]});
   if(path==='/itineraries/request-id')return Response.json({requestId:id});
   if(path===job)return Response.json({error:'NOT_FOUND'},{status:404});
   assert.equal(path,'/itineraries/jobs');
   const sent={...input};
   delete sent.activityPreferences;
   assert.deepEqual(JSON.parse(init.body),sent);
   return Response.json({requestId:REQUEST,status:'running'},{status:202});
  }};
 return {host,calls};
}
test('traveler calibration is explicit, offline, authenticated and bound to the new request',async()=>{
 for(const change of [{openaiConfigured:true},{providerResponses:'operator-pilot'},{database:'persistent_sqlite'},{fixture:false}]){
  const {host,calls}=fixture(change);
  await assert.rejects(openTravelerTest(host,createApiSource,true),/Unexpected test host/);
  assert.deepEqual(calls,['GET /health']);
 }
 await assert.rejects(openTravelerTest(fixture().host,createApiSource),/Unexpected test host/);
 await assert.rejects(openTravelerTest(fixture({},'another').host,createApiSource,true),/Unexpected calibration case/);
});
test('one session, only the pinned case, authenticated GET before sending',async()=>{
 const {host,calls}=fixture();
 const client=await openTravelerTest(host,createApiSource,true);
 assert.match(client.calibrationLabel,/معايرة/);
 for(const change of [{requestId:'other'},{planning:{}},{fixedAppointments:[]},{consent:false},
  {planning:{zone:'Europe/Madrid',basePlace:'example'}},{startDate:'2026-12-22'}]){
  await assert.rejects(client.acceptWholeJob({...input,...change}),{code:'OPERATOR_CASE_NOT_SENT'});
 }
 await client.acceptWholeJob(input);
 assert.deepEqual(calls,['GET /health','session','GET /me/trips','GET /itineraries/request-id','GET '+job,'POST /itineraries/jobs']);
});
