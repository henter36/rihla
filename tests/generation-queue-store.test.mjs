import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
import {normalizeGeneration} from '../server/itinerary-planner.mjs';
import {readGenerationStatus} from '../server/generation-job-status.mjs';
import {discardRestoredGenerationDrafts,purgeExpiredGenerationDrafts} from '../server/generation-job-store.mjs';
const requestId='11111111-1111-4111-8111-111111111111',now=Date.parse('2027-01-01T00:00:00Z');
function rawInput(){
 const date='2027-01-02';
 return {requestId,destination:'City',startDate:date,endDate:date,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true};
}
test('acceptance survives restart; one owner-scoped atomic handoff cannot be taken or accepted again',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-queue-')),path=join(dir,'db.sqlite');
 const clock=()=>now;
 let a=openOwnedStore(path,{ownerId:'owner_A',clock});
 const b=openOwnedStore(path,{ownerId:'owner_B',clock});
 try{
  const raw=rawInput();
  assert.deepEqual(a.acceptGenerationQueue(raw),{created:true,queued:true});
  assert.deepEqual(a.acceptGenerationQueue(raw),{created:false,queued:true});
  assert.throws(()=>a.acceptGenerationQueue({...raw,destination:'Other'}),{code:'GENERATION_REQUEST_ID_REUSED'});
  assert.equal(b.takeGenerationQueue(requestId),null);
  assert.equal(readGenerationStatus(b,requestId),null);
  a.close();a=null;a=openOwnedStore(path,{ownerId:'owner_A',clock});
  assert.deepEqual(readGenerationStatus(a,requestId),{requestId,status:'queued'});
  assert.throws(()=>a.finishGeneration(requestId,'blocked'),{code:'GENERATION_LEDGER_CONFLICT'});
  const input=a.takeGenerationQueue(requestId);
  assert.deepEqual(input,normalizeGeneration(raw,{now}));
  assert.equal(input.days[0].activities[0].start,840);
  assert.equal(a.takeGenerationQueue(requestId),null);
  assert.deepEqual(a.acceptGenerationQueue(raw),{created:false,queued:false});
  assert.deepEqual(readGenerationStatus(a,requestId),{requestId,status:'unknown_outcome'});
  assert.equal(b.acceptGenerationQueue(raw).created,true);
 }finally{a?.close();b.close();rmSync(dir,{recursive:true,force:true})}
});
test('queue expiration and restored backups erase the body but not the attempt ID',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-queue-expiry-')),path=join(dir,'db.sqlite');
 let at=now;
 const a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at}),db=new DatabaseSync(path);
 try{
  a.acceptGenerationQueue(rawInput());
  at+=30*60000;
  purgeExpiredGenerationDrafts(db,at);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_generation_queue').get().n,0);
  assert.equal(a.takeGenerationQueue(requestId),null);
  assert.equal(a.acceptGenerationQueue(rawInput()).created,false);
  const other={...rawInput(),requestId:'33333333-3333-4333-8333-333333333333'};
  a.acceptGenerationQueue(other);
  discardRestoredGenerationDrafts(db);
  assert.equal(a.takeGenerationQueue(other.requestId),null);
  assert.equal(a.acceptGenerationQueue(other).created,false);
 }finally{db.close();a.close();rmSync(dir,{recursive:true,force:true})}
});
test('a failed queue write rolls back acceptance and leaves no phantom job',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-queue-atomic-')),path=join(dir,'db.sqlite');
 const a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),db=new DatabaseSync(path);
 try{
  db.exec("CREATE TRIGGER fail_queue BEFORE INSERT ON owned_generation_queue BEGIN SELECT RAISE(ABORT,'test_failure'); END");
  assert.throws(()=>a.acceptGenerationQueue(rawInput()),/test_failure/);
  assert.equal(readGenerationStatus(a,requestId),null);
  db.exec('DROP TRIGGER fail_queue');
  assert.equal(a.acceptGenerationQueue(rawInput()).created,true);
 }finally{db.close();a.close();rmSync(dir,{recursive:true,force:true})}
});

test('reconnecting after the first planned day begins returns the recorded attempt without renewing expiry',()=>{
 let at=now;
 const a=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>at});
 try{
  const raw=rawInput();
  assert.equal(a.acceptGenerationQueue(raw).created,true);
  at=Date.parse('2027-01-02T09:00:00Z');
  assert.deepEqual(a.acceptGenerationQueue(raw),{created:false,queued:false});
  assert.equal(a.takeGenerationQueue(requestId),null);
  assert.equal(readGenerationStatus(a,requestId).status,'unknown_outcome');
  assert.throws(()=>a.acceptGenerationQueue({...raw,destination:'Other'}),{code:'GENERATION_REQUEST_ID_REUSED'});
  assert.throws(()=>a.acceptGenerationQueue({...raw,requestId:'22222222-2222-4222-8222-222222222222'}),{code:'GENERATION_DATE_OR_ZONE_INVALID'});
 }finally{a.close()}
});

test('handoff retains the exact normalized input without authorizing another dispatch',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-retained-input-')),path=join(dir,'db.sqlite');
 let at=now;const clock=()=>at;
 let a=openOwnedStore(path,{ownerId:'owner_A',clock});
 const b=openOwnedStore(path,{ownerId:'owner_B',clock}),db=new DatabaseSync(path);
 try{
  const raw=rawInput(),expected=normalizeGeneration(raw,{now});
  a.acceptGenerationQueue(raw);
  assert.equal(a.readRetainedGenerationInput(requestId),null);
  assert.deepEqual(a.takeGenerationQueue(requestId),expected);
  a.close();a=openOwnedStore(path,{ownerId:'owner_A',clock});
  assert.deepEqual(a.readRetainedGenerationInput(requestId),expected);
  assert.equal(a.readRetainedGenerationInput(requestId).days[0].activities[0].start,840);
  assert.equal(b.readRetainedGenerationInput(requestId),null);
  assert.equal(a.nextGenerationQueuedId(),null);
  assert.equal(a.takeGenerationQueue(requestId),null);
  assert.equal(readGenerationStatus(a,requestId).status,'unknown_outcome');
  assert.deepEqual(a.acceptGenerationQueue(raw),{created:false,queued:false});
  db.prepare('UPDATE owned_attempts SET resume_input=? WHERE owner_id=? AND id=?').run('{}','owner_A',requestId);
  assert.throws(()=>a.readRetainedGenerationInput(requestId),{code:'GENERATION_LEDGER_CONFLICT'});
  db.prepare('UPDATE owned_attempts SET resume_input=? WHERE owner_id=? AND id=?').run(JSON.stringify(expected),'owner_A',requestId);
  at+=30*60000;
  assert.equal(a.readRetainedGenerationInput(requestId),null);
  purgeExpiredGenerationDrafts(db,at);
  assert.deepEqual({...db.prepare('SELECT resume_input,resume_expires_at FROM owned_attempts WHERE owner_id=? AND id=?').get('owner_A',requestId)},{resume_input:null,resume_expires_at:null});
 }finally{db.close();a.close();b.close();rmSync(dir,{recursive:true,force:true})}
});
test('handoff and retained input are atomic, and terminal or backup recovery removes the input',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-retained-atomic-')),path=join(dir,'db.sqlite');
 const a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),db=new DatabaseSync(path);
 try{
  a.acceptGenerationQueue(rawInput());
  db.exec("CREATE TRIGGER fail_handoff BEFORE DELETE ON owned_generation_queue BEGIN SELECT RAISE(ABORT,'test_failure'); END");
  assert.throws(()=>a.takeGenerationQueue(requestId),/test_failure/);
  assert.equal(a.isGenerationQueued(requestId),true);
  assert.equal(a.readRetainedGenerationInput(requestId),null);
  db.exec('DROP TRIGGER fail_handoff');
  a.takeGenerationQueue(requestId);
  a.finishGeneration(requestId,'blocked');
  assert.equal(a.readRetainedGenerationInput(requestId),null);
  assert.equal(db.prepare('SELECT resume_input FROM owned_attempts WHERE id=?').get(requestId).resume_input,null);
  const other='22222222-2222-4222-8222-222222222222';
  a.acceptGenerationQueue({...rawInput(),requestId:other});
  a.takeGenerationQueue(other);
  discardRestoredGenerationDrafts(db);
  assert.equal(a.readRetainedGenerationInput(other),null);
  assert.equal(db.prepare('SELECT resume_input FROM owned_attempts WHERE id=?').get(other).resume_input,null);
  assert.equal(a.acceptGenerationQueue({...rawInput(),requestId:other}).created,false);
 }finally{db.close();a.close();rmSync(dir,{recursive:true,force:true})}
});

test('fenced handoff and compare-and-swap recovery reject stale workers before checkpoint or completion',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-execution-fence-')),path=join(dir,'db.sqlite');
 const clock=()=>now,a=openOwnedStore(path,{ownerId:'owner_A',clock}),b=openOwnedStore(path,{ownerId:'owner_A',clock}),other=openOwnedStore(path,{ownerId:'owner_B',clock});
 try{
  a.acceptGenerationQueue(rawInput());
  const first=a.takeGenerationExecution(requestId);
  assert.ok(first.executionToken);
  assert.equal(b.takeGenerationExecution(requestId),null);
  assert.equal(other.readGenerationRecovery(requestId),null);
  const expected=b.readGenerationRecovery(requestId);
  assert.equal(expected.progress,null);
  const recovered=b.claimGenerationRecovery(requestId,expected);
  assert.deepEqual(recovered.input,first.input);
  assert.notEqual(recovered.executionToken,first.executionToken);
  assert.equal(a.claimGenerationRecovery(requestId,expected),null);
  assert.equal(other.claimGenerationRecovery(requestId,expected),null);
  const state={version:1,status:'running',createdAt:now,stages:{}};
  assert.throws(()=>a.checkpointGenerationProgress(requestId,state,{executionToken:first.executionToken}),{code:'GENERATION_LEDGER_CONFLICT'});
  assert.throws(()=>a.checkpointGenerationProgress(requestId,state),{code:'GENERATION_LEDGER_CONFLICT'});
  assert.throws(()=>a.finishGeneration(requestId,'blocked',first.executionToken),{code:'GENERATION_LEDGER_CONFLICT'});
  b.checkpointGenerationProgress(requestId,state,{executionToken:recovered.executionToken});
  b.finishGeneration(requestId,'blocked',recovered.executionToken);
  assert.equal(a.readGenerationRecovery(requestId),null);
 }finally{other.close();b.close();a.close();rmSync(dir,{recursive:true,force:true})}
});
test('ownership transfer compares exact durable progress and refuses unresolved external operations',()=>{
 const a=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});
 try{
  a.acceptGenerationQueue(rawInput());
  const first=a.takeGenerationExecution(requestId),expected=a.readGenerationRecovery(requestId);
  const state={version:1,status:'running',createdAt:now,stages:{'provider:discovery':{status:'started',startedAt:now}}};
  a.checkpointGenerationProgress(requestId,state,{executionToken:first.executionToken});
  assert.equal(a.claimGenerationRecovery(requestId,expected),null);
  assert.throws(()=>a.claimGenerationRecovery(requestId,a.readGenerationRecovery(requestId)),{code:'STAGE_REQUIRES_REVIEW'});
  assert.equal(a.readGenerationRecovery(requestId).executionToken,first.executionToken);
  a.finishGeneration(requestId,'blocked',first.executionToken);
  const legacy='22222222-2222-4222-8222-222222222222';
  a.acceptGenerationQueue({...rawInput(),requestId:legacy});
  a.takeGenerationQueue(legacy);
  assert.equal(a.readGenerationRecovery(legacy),null);
  assert.equal(a.claimGenerationRecovery(legacy,expected),null);
 }finally{a.close()}
});
