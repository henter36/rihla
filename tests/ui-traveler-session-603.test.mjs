import test from 'node:test';
import assert from 'node:assert/strict';
import {openTravelerTest} from '../mobile/ui/traveler-test-session.cjs';
import nt from '../mobile/ui/new-trip-model.cjs';

const health={mode:'synthetic-whole-reference-fixture',fixture:true,providerResponses:'synthetic',
 openaiConfigured:false,mapsConfigured:false,bookingChanges:false,database:'temporary_sqlite',
 generationStrategy:'reference_model',referenceWholeJourneyVersion:2};
const base='http://127.0.0.1:8788';

test('traveler acceptance rejects an unexpected host before taking a session',async()=>{
 let taken=0;
 const host={location:{origin:base},takeTravelerSession:()=>{taken++;return ''}};
 for(const change of [{fixture:false},{providerResponses:'operator-pilot'},{openaiConfigured:true},{database:'persistent_sqlite'}]){
  host.fetch=async()=>Response.json({...health,...change});
  await assert.rejects(openTravelerTest(host),/Unexpected test host/);
 }
 host.location.origin='https://example.invalid';
 await assert.rejects(openTravelerTest(host),/Local session required/);
 assert.equal(taken,0);
});

test('a valid-looking credential cannot enter the traveler shell if refused by the server',async()=>{
 const host={location:{origin:base},takeTravelerSession:()=>'rihla-fixture-'+'a'.repeat(64),
  fetch:async()=>Response.json(health)};
 await assert.rejects(openTravelerTest(host,({fetcher})=>({get:async path=>{
  assert.equal(path,'/me/trips');
  assert.throws(()=>fetcher('https://example.invalid'),/Unexpected test origin/);
  throw new Error('unauthorized');
 }})),/unauthorized/);
});

test('appointment zone is explicit and is never sent for an empty appointment list',()=>{
 const now=Date.parse('2026-12-18T12:00:00Z');
 const form={...nt.initialForm(now),origin:'الرياض',destination:'مدريد وإشبيلية',wholeJourney:true,
  startDate:'2026-12-22',days:4,adults:2,fixed:[{title:'موعد',place:'مدريد',date:'2026-12-23',start:'15:00',duration:'60'}]};
 const build=()=>nt.buildRequest(form,'11111111-1111-4111-8111-111111111111',now);
 assert.equal(build().planning.zone,undefined);
 form.appointmentZone='Europe/Madrid';
 assert.deepEqual(build().planning,{zone:'Europe/Madrid'});
 form.fixed=[];
 assert.deepEqual(build().planning,{});
});
