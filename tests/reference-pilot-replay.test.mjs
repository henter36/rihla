import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createReferenceDeviceSession} from '../server/reference-device-fixture.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {initializeGenerationJobMetadata,generationJobAccess,generationDraftsForExport} from '../server/generation-job-store.mjs';
import {referenceFixtureApprovalAccess} from '../server/reference-fixture-approval.mjs';
import {referenceDraftEnvelope,referenceModelEnvelope,referenceFixtureSummaries} from '../server/reference-journey-envelopes.mjs';
import {referencePlanTaskDefinition} from '../server/reference-plan-task-definition.mjs';
import {referenceVisitIdentity} from '../server/reference-observed-view.mjs';
import {replayReferencePilot} from '../server/reference-pilot-replay.mjs';

const {task,strategy,version,fingerprint}=referencePlanTaskDefinition();
const fact={basis:'source_reported',citations:[{url:'https://unverified.example',quote:'not independent evidence'}]};
const estimate={basis:'model_estimate',citations:[]};
const place={name:'Fixture market',address:'Fixture street',identity:fact,location:fact};
const visit={id:'v1',title:'Fixture event',kind:'event',protectedActivityId:null,place,start:810,durationMinutes:135,
 duration:estimate,dateEvidence:fact,hours:fact,openingStart:660,openingEnd:1260,summary:null,price:null,
 priceEvidence:fact,availability:'unknown',availabilityEvidence:fact,note:null};
const day={id:'d1',date:'2026-12-22',zone:'Europe/Madrid',city:'Fixture',start:540,end:1140,startPlace:place,endPlace:place,
 visits:[visit],legs:[
  {id:'l1',fromId:'start',toId:'v1',mode:'walk',departAt:'2026-12-22T13:00:00+01:00',arriveAt:'2026-12-22T13:30:00+01:00',durationMinutes:30,duration:estimate,note:null},
  {id:'l2',fromId:'v1',toId:'end',mode:'walk',departAt:'2026-12-22T15:45:00+01:00',arriveAt:'2026-12-22T16:15:00+01:00',durationMinutes:30,duration:estimate,note:null}
 ],preliminaryOptions:[],freeTimeNote:null};
const report={caseId:'MAD22-REFERENCE-01',runId:'fixture-sol',identity:{task,strategy,version,fingerprint},result:'plan',
 plan:{schemaVersion:1,result:'plan',days:[day],question:null}};
const reportText=JSON.stringify(report);
const stamp='2026-12-11T10:00:00.000Z',now='2026-12-11T11:00:00.000Z';
const source={id:'s1',url:'https://official.example/market',title:'Fixture official source',retrievedAt:stamp};
const observation=(field,value)=>({subjectId:visit.id,identity:referenceVisitIdentity(visit),date:day.date,field,value,
 basis:'source_reported',sourceId:source.id,checkedAt:stamp});
const evidence={runId:report.runId,reportSha256:createHash('sha256').update(reportText).digest('hex'),
 sources:[source],observations:[observation('identity',place.name),observation('date',day.date),observation('location',place.address),observation('hours',{start:660,end:1260})]};

test('replay normalizes boundary mismatch without a provider call or claiming unverified event',()=>{
 const replay=replayReferencePilot(reportText);
 assert.equal(replay.networkExecuted,false);
 assert.equal(replay.reviewBasis,'no_independent_observations');
 assert.equal(replay.diagnosticsBefore.length,4);
 assert.deepEqual(replay.diagnosticsAfter,[]);
 assert.equal(replay.displayedVisits,0);
 assert.equal(replay.preliminaryOptions,1);
 assert.equal(replay.endpointChanges.length,2);
 assert.ok(!JSON.stringify(replay).includes('not independent evidence'));
});
test('exact report-bound operator observations retain the visit and both transitions',()=>{
 const replay=replayReferencePilot(reportText,{evidenceText:JSON.stringify(evidence),now});
 assert.equal(replay.reviewBasis,'operator_supplied_observations');
 assert.equal(replay.displayedVisits,1);
 assert.equal(replay.preliminaryOptions,0);
 assert.equal(replay.plan.days[0].visits[0].kind,'event');
 assert.equal(replay.plan.days[0].visits[0].availability,'unknown');
 assert.equal(replay.plan.days[0].legs[0].fromId,'d1:start');
 assert.equal(replay.plan.days[0].legs[1].toId,'d1:end');
 assert.equal(replay.plan.days[0].visits[0].start,810);
 assert.equal(replay.plan.readiness,'conditional');
});
test('replay rejects mismatched report bytes or run and malformed structured result',()=>{
 for(const patch of [{runId:'different'},{reportSha256:'different'}]){
  assert.throws(()=>replayReferencePilot(reportText,{evidenceText:JSON.stringify({...evidence,...patch}),now}),{code:'REFERENCE_REPLAY_INVALID'});
 }
 assert.throws(()=>replayReferencePilot(reportText+'\n',{evidenceText:JSON.stringify(evidence),now}),{code:'REFERENCE_REPLAY_INVALID'});
 const changed={...report,identity:{...report.identity,fingerprint:'different'}};
 assert.throws(()=>replayReferencePilot(JSON.stringify(changed)),{code:'REFERENCE_DEFINITION_MISMATCH'});
 const invalid={...report,plan:{...report.plan,days:[{...day,visits:[{...visit,verification:'supported'}]}]}};
 assert.throws(()=>replayReferencePilot(JSON.stringify(invalid)),{code:'REFERENCE_RESPONSE_INVALID'});
});

test('report-bound observed fixture preserves evidence from draft through atomic save and native read',()=>{
 const db=new DatabaseSync(':memory:'),at=Date.parse(now),ownerId='owner_A';
 const requestId='11111111-1111-4111-8111-111111111111',tripId='22222222-2222-4222-8222-222222222222';
 try{
  db.exec(`PRAGMA foreign_keys=ON;
   CREATE TABLE owned_trips(id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(owner_id,id));
   CREATE TABLE owned_attempts(owner_id TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,status TEXT NOT NULL,PRIMARY KEY(owner_id,id));`);
  initializeGenerationJobMetadata(db);
  const access=id=>generationJobAccess(db,id,{clock:()=>at,referenceFixtures:true});
  const store=access(ownerId),other=access('owner_B');
  assert.equal(generationJobAccess(db,ownerId,{clock:()=>at}).completeObservedReferenceFixture,undefined);
  const options={tripId,revision:1,reportText,evidenceText:JSON.stringify(evidence)};
  store.claimObservedReferenceFixture(requestId,options);
  assert.throws(()=>store.completeObservedReferenceFixture(requestId,{...options,reportText:reportText+' '}),{code:'GENERATION_LEDGER_CONFLICT'});
  assert.equal(store.readGenerationJob(requestId).status,'started');
  const complete=store.completeObservedReferenceFixture(requestId,options);
  const stored=store.readReferenceGenerationFixture(requestId);
  assert.equal(stored.snapshot.version,4);
  assert.equal(stored.snapshot.referencePlan.days[0].visits[0].kind,'event');
  assert.deepEqual(stored.snapshot.referencePlan.sources,[source]);
  assert.equal(other.readReferenceGenerationFixture(requestId),null);
  assert.throws(()=>store.readGenerationDraft(requestId),{code:'REFERENCE_DRAFT_REQUIRES_REFERENCE_READER'});
  const draft=referenceDraftEnvelope({status:'draft_ready',requestId,draftTripId:tripId,draftRevision:1,expiresAt:new Date(complete.expiresAt).toISOString(),referencePlan:stored.snapshot.referencePlan},{ownedAppointments:[],now:at});
  assert.equal(draft.canApprove,true);
  assert.deepEqual(generationDraftsForExport(db,ownerId,at)[0].referencePlan,draft.referencePlan);
  assert.deepEqual(generationDraftsForExport(db,'owner_B',at),[]);
  const approve=referenceFixtureApprovalAccess(db,{ownerId,clock:()=>at,referenceFixtures:true});
  const approval={saveMode:'planning',baseRevision:1,acceptTentativeActivities:true};
  assert.throws(()=>approve.approve(requestId,{approval,expectedFingerprint:'wrong',ownedAppointments:[]}),{code:'REFERENCE_APPROVAL_STALE'});
  const saved=approve.approve(requestId,{approval,expectedFingerprint:stored.snapshotFingerprint,ownedAppointments:[]});
  assert.equal(saved.revision,2);
  assert.equal(saved.bookingExecuted,false);
  assert.deepEqual(referenceModelEnvelope(approve.get(tripId).trip).referencePlan,draft.referencePlan);
  assert.deepEqual(referenceFixtureSummaries(db,{ownerId:'owner_B',now:at,referenceFixtures:true}),[]);
  assert.equal(referenceFixtureSummaries(db,{ownerId,now:at,referenceFixtures:true})[0].id,tripId);
  assert.deepEqual(generationDraftsForExport(db,ownerId,at),[]);
 }finally{db.close()}
});

function publicReplayFixture(){
 const raw=structuredClone(report);
 raw.runId='MAD22-REFERENCE-01-SOL';
 const d=raw.plan.days[0];
 d.city='مدريد';
 d.visits=[{...structuredClone(visit),id:'park',kind:'place',start:570,durationMinutes:60},
  structuredClone(visit),{...structuredClone(visit),id:'museum',kind:'place',start:970,durationMinutes:145}];
 const leg=(id,fromId,toId,departAt,arriveAt,durationMinutes)=>({id,fromId,toId,mode:'walk',
  departAt:'2026-12-22T'+departAt+':00+01:00',arriveAt:'2026-12-22T'+arriveAt+':00+01:00',durationMinutes,duration:estimate,note:null});
 d.legs=[leg('a','start','park','09:00','09:30',30),leg('b','park','v1','10:30','11:00',30),
  leg('c','v1','museum','15:45','16:10',25),leg('d','museum','end','18:35','19:00',25)];
 const text=JSON.stringify(raw);
 return {reportText:text,evidenceText:JSON.stringify({...evidence,runId:raw.runId,reportSha256:createHash('sha256').update(text).digest('hex')})};
}
test('operator must explicitly select the new report run; byte binding still applies',()=>{
 const old=publicReplayFixture(), runId='fresh-madrid-test';
 const reportText=JSON.stringify({...JSON.parse(old.reportText),runId});
 const evidenceText=JSON.stringify({...JSON.parse(old.evidenceText),runId,
  reportSha256:createHash('sha256').update(reportText).digest('hex')});
 const scope={authorized:()=>true,assertLive(){}},clock=()=>Date.parse(now);
 const replay={reportText,evidenceText};
 assert.throws(()=>createReferenceDeviceSession({scope,clock,replay}),{code:'REFERENCE_FIXTURE_INPUT_INVALID'});
 assert.throws(()=>createReferenceDeviceSession({scope,clock,replay:{...replay,expectedRunId:'wrong-run'}}),{code:'REFERENCE_FIXTURE_INPUT_INVALID'});
 assert.throws(()=>createReferenceDeviceSession({scope,clock,replay:{reportText:reportText+' ',evidenceText,expectedRunId:runId}}),{code:'REFERENCE_REPLAY_INVALID'});
 createReferenceDeviceSession({scope,clock,replay:{...replay,expectedRunId:runId}}).close();
});
test('operator report replay host saves the unchanged observed plan and rejects mismatched inputs',async()=>{
 const replay=publicReplayFixture(),clock=()=>Date.parse(now);
 const scope={authorized:()=>true,assertLive(){}};
 assert.throws(()=>createReferenceDeviceSession({scope,clock,replay:{...replay,evidenceText:undefined}}),{code:'REFERENCE_FIXTURE_INPUT_INVALID'});
 assert.throws(()=>createReferenceDeviceSession({scope,clock,replay:{...replay,reportText:replay.reportText+' '}}),{code:'REFERENCE_REPLAY_INVALID'});
 const session=createReferenceDeviceSession({scope,clock,replay});
 const server=createServer(session.handler);
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+server.address().port,headers={'Content-Type':'application/json'};
  const get=path=>fetch(base+path),post=(path,body)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify(body)});
  const {requestId}=await (await get('/itineraries/request-id')).json();
  const input={requestId,destination:'مدريد',startDate:day.date,endDate:day.date,travelers:{adults:2,children:0},
   planning:{basePlace:place.name,zone:day.zone,mode:'walk',start:540,end:1140},consent:true};
  const jobs='/itineraries/jobs',draftPath='/itineraries/'+requestId;
  assert.equal((await post(jobs,{...input,travelers:{adults:1,children:1}})).status,400);
  assert.equal((await post(jobs,{...input,planning:{...input.planning,end:1200}})).status,400);
  const job=await (await post(jobs,input)).json();
  assert.equal(job.status,'draft_ready',JSON.stringify(job));
  assert.deepEqual(await (await post(jobs,input)).json(),job);
  const draft=await (await get(draftPath)).json();
  const expected=replayReferencePilot(replay.reportText,{evidenceText:replay.evidenceText,now}).plan;
  assert.deepEqual(draft.referencePlan,expected);
  assert.equal(draft.canApprove,true);
  assert.equal(draft.referencePlan.days[0].visits.length,3);
  assert.equal(draft.referencePlan.days[0].legs.length,4);
  const saved=await post(draftPath+'/approve',{saveMode:'planning',baseRevision:1,acceptTentativeActivities:true});
  assert.equal(saved.status,201);
  const {trip,bookingExecuted}=await saved.json();
  assert.equal(bookingExecuted,false);
  assert.deepEqual((await (await get('/trips/'+trip.id+'/model')).json()).referencePlan,expected);
  assert.equal((await (await get('/me/trips')).json()).trips[0].id,trip.id);
  assert.equal((await post(draftPath+'/approve',{saveMode:'planning',baseRevision:1,acceptTentativeActivities:true})).status,409);
 }finally{await new Promise(resolve=>{server.close(resolve);server.closeAllConnections()});session.close()}
});
