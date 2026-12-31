import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';

const owner='conversion-owner',model='synthetic-only';
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
const form={destination:'PRIVATE DESTINATION',startDate:'2027-06-01',durationDays:3,
 travelers:{adults:2,children:0},planning:{zone:'Europe/Madrid'},travelerScenario:{preferences:'PRIVATE WISH',totalBudget:{amount:5000,currency:'SAR'}},
 fixedAppointments:[{date:'2027-06-02',title:'PRIVATE FIXED',place:'PRIVATE MUSEUM',start:600,duration:60}]};
const proposal={startDate:'2027-06-01',endDate:'2027-06-03',reason:'PRIVATE MODEL SUGGESTION'};
const contents=dir=>Object.fromEntries(readdirSync(dir).filter(n=>!n.endsWith('-shm')).sort((a,b)=>a.localeCompare(b)).map(name=>[name,readFileSync(join(dir,name))]));
const readOnly=directory=>openGeneralOperatorAccess(directory,{testOnly:true,model,reopen:true,recoveryOnly:true,travelerAnswer:true,env:{}});
async function setup(t,{source=form,edit=true}={}){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'native-date-conversion-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const now=Date.now(),grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:directory,ownerId:owner,
  decisionRef:model,model,approvedAt:now-1000,expiresAt:now+3600000,maxRequests:1,
  perRequestMicros:10000000,totalMicros:10000000,inputTokenAllowance:500000,timeoutMs:900000,
  requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 let calls=0;
 const access=openGeneralOperatorAccess(directory,{testOnly:true,model,grant,travelerAnswer:true,
  env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},
  testTransport:async(body,callbacks)=>{
   calls++;
   const raw=syntheticTravelerAnswer(body),part=raw.output[0].content[0],answer=JSON.parse(part.text);
   answer.period=proposal;
   if(!source.destination)answer.stops=[{city:'PRIVATE MODEL CITY',country:null,zone:null,arrivalDate:proposal.startDate,departureDate:proposal.endDate}];
   part.text=JSON.stringify(answer);
   callbacks.onRawResponse(Buffer.from(JSON.stringify(raw,null,2)),{httpStatus:200,providerRequestId:null});
   return raw;
  }});
 try{
  const api=access.forOwner(owner),requestId=api.createSession().requestId,input={...source,requestId};
  const preview=api.preview(input);api.finalize(input,preview.binding);
  const state=await api.run(requestId,preview.binding);assert.equal(state.status,'completed');
  const {trip:{id}}=api.trips.save(requestId,state.binding,'draft');
  let trip=api.trips.get(id);
  if(edit){
   const choice=trip.choices[0];assert.ok(choice);
   const command={tripId:id,baseRevision:trip.revision,activityId:choice.id,proposedStart:choice.proposedStart};
   const preview=api.trips.previewEdit(command);api.trips.approveEdit(command,preview.previewFingerprint);
   trip=api.trips.get(id);
  }
  const target=api.createSession().requestId,locked=api.createSession().requestId;
  const lockedInput={requestId:locked,destination:'OTHER PRIVATE',startDate:'2027-06-01',endDate:'2027-06-03'};
  api.finalize(lockedInput,api.preview(lockedInput).binding);
  const foreign=access.forOwner('foreign-owner').createSession().requestId;
  return {directory,trip,requestId,target,locked,foreign,calls:()=>calls,
   command:{tripId:id,baseRevision:trip.revision,requestId:target,startDate:'2027-06-01',endDate:'2027-06-04'}};
 }finally{access.close()}
}

test('prepares explicit dates on the edited owned draft without dispatching, locking or changing it',async t=>{
 const f=await setup(t),before=contents(f.directory),network=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 let candidate;
 const access=readOnly(f.directory);
 try{
  const api=access.forOwner(owner);
  candidate=api.trips.prepareDateConversion(f.command);
  assert.equal(candidate.version,1);assert.equal(candidate.status,'date_conversion_prepared');
  assert.deepEqual(candidate.selection,{confirmed:{startDate:'2027-06-01',endDate:null},chosen:{startDate:'2027-06-01',endDate:'2027-06-04'},
   changedKnownDates:[],previousDurationDays:3,durationDays:4,suggested:proposal});
  assert.deepEqual(candidate.input,{...form,requestId:f.target,startDate:'2027-06-01',endDate:'2027-06-04',durationDays:4});
  assert.equal(candidate.source.tripId,f.trip.id);assert.equal(candidate.source.baseRevision,3);
  assert.equal(candidate.source.requestId,f.requestId);assert.equal(candidate.source.archiveSha256,f.trip.archiveSha256);
  assert.equal(candidate.source.receiptId,f.trip.receiptId);assert.equal(candidate.source.requestFingerprint,f.trip.requestFingerprint);
  assert.equal(candidate.target.requestId,f.target);
  assert.deepEqual(candidate.priorPlan,{view:f.trip.view,review:f.trip.review});
  assert.equal(candidate.dispatchApproved,false);assert.equal(candidate.networkExecuted,false);assert.equal(candidate.bookingExecuted,false);
  assert.equal(Object.hasOwn(candidate,'requestBody'),false);
  assert.equal(api.recover(f.target).status,'session_open');assert.equal(api.recover(f.target).receipt,null);
  assert.deepEqual(api.trips.get(f.trip.id),f.trip);assert.deepEqual(api.trips.list(),[f.trip]);
  const changed=api.trips.prepareDateConversion({...f.command,startDate:'2027-06-02'});
  assert.deepEqual(changed.selection.changedKnownDates,['startDate']);
  assert.equal(changed.selection.durationDays,3);assert.notEqual(changed.candidateFingerprint,candidate.candidateFingerprint);
 }finally{access.close()}
 const reopened=readOnly(f.directory);
 try{assert.deepEqual(reopened.forOwner(owner).trips.prepareDateConversion(f.command),candidate)}
 finally{reopened.close()}
 assert.equal(f.calls(),1);assert.equal(network.mock.callCount(),0);assert.deepEqual(contents(f.directory),before);
});

test('source ownership, exact revision, fresh target and protected dates are enforced without any write',async t=>{
 const f=await setup(t),before=contents(f.directory);
 const access=readOnly(f.directory);
 try{
  const api=access.forOwner(owner),prepare=command=>api.trips.prepareDateConversion(command);
  assert.throws(()=>access.forOwner('foreign-owner').trips.prepareDateConversion({...f.command,requestId:f.foreign}),{code:'GENERAL_TRIP_NOT_FOUND'});
  assert.throws(()=>prepare({...f.command,requestId:f.foreign}),{code:'GENERAL_OPERATOR_NOT_FOUND'});
  assert.throws(()=>prepare({...f.command,requestId:randomUUID()}),{code:'GENERAL_OPERATOR_NOT_FOUND'});
  assert.throws(()=>prepare({...f.command,baseRevision:2}),{code:'REFERENCE_CONVERSION_STALE'});
  for(const requestId of [f.requestId,f.locked])assert.throws(()=>prepare({...f.command,requestId}),{code:'REFERENCE_CONVERSION_TARGET_UNAVAILABLE'});
  for(const changed of [{startDate:'2027-02-29'},{endDate:'2027-05-31'},{owner:'foreign-owner'},{priorPlan:{}}]){
   assert.throws(()=>prepare({...f.command,...changed}),{code:'REFERENCE_CONVERSION_INVALID'});
  }
  assert.throws(()=>prepare({...f.command,startDate:'2027-06-03'}),{code:'REFERENCE_WHOLE_INPUT_INVALID'});
  assert.deepEqual(api.trips.get(f.trip.id),f.trip);
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});

test('free description without origin or dates keeps GPT proposed values separate from new explicit input',async t=>{
 const source={travelerScenario:{preferences:'PRIVATE FREE REQUEST'}},f=await setup(t,{source,edit:false});
 const before=contents(f.directory),access=readOnly(f.directory);
 try{
  const candidate=access.forOwner(owner).trips.prepareDateConversion(f.command);
  assert.deepEqual(candidate.selection.confirmed,{startDate:null,endDate:null});
  assert.deepEqual(candidate.selection.suggested,proposal);
  assert.deepEqual(candidate.input,{...source,requestId:f.target,startDate:f.command.startDate,endDate:f.command.endDate});
  assert.deepEqual(candidate.selection.changedKnownDates,[]);
  assert.equal(candidate.selection.previousDurationDays,null);
  assert.equal(candidate.priorPlan.view.stops[0].city,'PRIVATE MODEL CITY');
  assert.equal(Object.hasOwn(candidate.input,'destination'),false);
  assert.equal(Object.hasOwn(candidate.input,'origin'),false);
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});

test('a trip whose input already has both dates is not a flexible conversion',async t=>{
 const f=await setup(t,{source:{...form,endDate:'2027-06-03'},edit:false}),before=contents(f.directory);
 const access=readOnly(f.directory);
 try{
  assert.throws(()=>access.forOwner(owner).trips.prepareDateConversion(f.command),{code:'REFERENCE_CONVERSION_NOT_FLEXIBLE'});
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});

test('a known end date and protected return window are retained, while contradictory narrowing is rejected',async t=>{
 const {startDate,...rest}=form;
 const source={...rest,endDate:'2027-06-04',travelerScenario:{...form.travelerScenario,
  departure:{earliest:'2027-06-03T16:00:00+02:00',latest:'2027-06-03T21:00:00+02:00'},returnArrivalDate:'2027-06-04'}};
 assert.equal(startDate,'2027-06-01');
 const f=await setup(t,{source,edit:false}),before=contents(f.directory),access=readOnly(f.directory);
 try{
  const prepare=command=>access.forOwner(owner).trips.prepareDateConversion(command),candidate=prepare(f.command);
  assert.deepEqual(candidate.selection.confirmed,{startDate:null,endDate:'2027-06-04'});
  assert.deepEqual(candidate.input.travelerScenario,source.travelerScenario);
  assert.throws(()=>prepare({...f.command,endDate:'2027-06-02'}),{code:'GENERAL_CALIBRATION_INPUT_INVALID'});
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});

test('a missing source archive never prepares a conversion from the parsed database result alone',async t=>{
 const f=await setup(t,{edit:false});
 rmSync(join(f.directory,'general-operator-response-single_operator_test_request-'+f.trip.receiptId+'.json'));
 const before=contents(f.directory),access=readOnly(f.directory);
 try{
  const api=access.forOwner(owner);
  assert.throws(()=>api.trips.prepareDateConversion(f.command),{code:'GENERAL_TRIP_REVIEW_REQUIRED'});
  assert.equal(api.recover(f.target).status,'session_open');
  assert.equal(api.recover(f.target).receipt,null);
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});
