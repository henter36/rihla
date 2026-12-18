// Test-only pipe. No listener, credentials, network transport or new HTTP status.
import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';
import {closeSync,lstatSync,openSync,readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createUnifiedFixtureDatabase,openBackgroundProofDatabase} from '../server/unified-fixture-database.mjs';
import {flexibleBackgroundProofAttemptAccess} from '../server/flexible-plan-attempt-fixture.mjs';
import {flexiblePilotBackgroundFixture} from '../server/flexible-pilot-background-fixture.mjs';
import {unifiedTripSummary} from '../server/unified-trip-summary.mjs';
import {matchesUnifiedFixtureShape} from '../server/unified-saved-fixture-reader.mjs';

const sample=JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8'));
// The trusted test launcher supplies configuration, never a path in CLI args.
const directory=process.env.RIHLA_BACKGROUND_PROOF_DIRECTORY,reopen=process.argv[2]==='--reopen';
assert.ok(process.argv.length===2||(process.argv.length===3&&reopen&&directory),'invalid proof arguments');
const db=directory?openBackgroundProofDatabase(directory,{testOnly:true,reopen}):createUnifiedFixtureDatabase();
function openProviderLedger(){
 const location=db.prepare('PRAGMA database_list').get().file;
 if(!location){return new DatabaseSync(':memory:')}
 // Derive from the already validated attempt file, not the launcher input.
 const file=join(dirname(location),'synthetic-provider.sqlite');
 if(reopen){
  const info=lstatSync(file);
  assert.ok(info.isFile()&&info.nlink===1&&(info.mode&0o077)===0,'invalid provider proof file');
 }else{closeSync(openSync(file,'wx',0o600))}
 return new DatabaseSync(file);
}
const ledger=openProviderLedger();
const providerApplicationId=0x52495050;
if(reopen){
 assert.equal(ledger.prepare('PRAGMA application_id').get().application_id,providerApplicationId);
}else{
 ledger.exec(`PRAGMA application_id=${providerApplicationId};
  CREATE TABLE synthetic_calls(method TEXT NOT NULL);
  CREATE TABLE synthetic_clock(id INTEGER PRIMARY KEY CHECK(id=1),elapsed INTEGER NOT NULL);
  INSERT INTO synthetic_clock(id,elapsed) VALUES(1,0);`);
}
const calls=()=>ledger.prepare('SELECT method FROM synthetic_calls ORDER BY rowid').all().map(row=>row.method);
const provider='resp_synthetic_web_598',ownerId='synthetic_owner';
const attempt=db.prepare('SELECT id FROM owned_attempts WHERE owner_id=?').get(ownerId);
let elapsed=ledger.prepare('SELECT elapsed FROM synthetic_clock WHERE id=1').get().elapsed;
let request=attempt?{...sample.request,requestId:attempt.id}:undefined;
function advanceClock(value){
 ledger.prepare('UPDATE synthetic_clock SET elapsed=? WHERE id=1').run(value);
 elapsed=value;
}
function readAuthorizedContext(id){
 return request && id===request.requestId ? {request,selectedPlaces:[],protectedBookings:[],fixedAppointments:[]} : null;
}
async function transport(input){
 ledger.prepare('INSERT INTO synthetic_calls(method) VALUES(?)').run(input.method);
 if(input.method==='POST'){
  assert.equal(calls().length,1);
  return {id:provider,status:'queued'};
 }
 assert.equal(input.method,'GET');
 assert.equal(input.path,'/v1/responses/'+provider);
 if(elapsed<301000)return {id:provider,status:'in_progress'};
 return {id:provider,status:'completed',model:'synthetic-background-pilot',
  output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(sample.model)}]}],
  usage:{input_tokens:1000,output_tokens:500,input_tokens_details:{cached_tokens:0},output_tokens_details:{reasoning_tokens:250}}};
}
const background=flexiblePilotBackgroundFixture(ledger,{ownerId,transport,readAuthorizedContext,testOnly:true});
const access=flexibleBackgroundProofAttemptAccess(db,{ownerId,readAuthorizedContext,background,testOnly:true,
 clock:()=>Date.parse('2026-12-17T04:00:00Z')+elapsed});
function checked(name,body){
 assert.ok(matchesUnifiedFixtureShape(name,body),name);
 return body;
}
function saved(){
 return db.prepare('SELECT body FROM owned_trips WHERE owner_id=?').all(ownerId).map(row=>JSON.parse(row.body).trip);
}
async function handle({op,body}){
 if(op==='advance'){
  assert.deepEqual(calls(),['POST']);
  advanceClock(200000);
  assert.equal((await background.pollExisting(request)).status,'in_progress');
  advanceClock(301000);
  assert.equal((await background.pollExisting(request)).status,'completed');
  return elapsed;
 }
 if(op==='finish'){
  assert.deepEqual(calls(),['POST','GET','GET']);
  assert.equal(saved().length,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_attempts').get().n,1);
  return calls();
 }
 if(op==='trips')return checked('UnifiedTripFixtureListProposed',{trips:saved().map(trip=>unifiedTripSummary(trip))});
 if(op.startsWith('trips/'))return checked('UnifiedTripSavedProposed',saved().find(t=>'trips/'+t.id===op));
 if(op==='save')return checked('UnifiedTripSavedProposed',access.saveFirst(checked('UnifiedTripSaveProposed',body)));
 checked('UnifiedTripRequestProposed',body);
 if(op==='requests'){
  assert.equal(request,undefined);
  request={...sample.request,requestId:body.requestId};
 }else assert.equal(op,'recover');
 assert.deepEqual(body,request);
 const result=op==='requests'?await access.start(body):access.recover(body);
 return checked('UnifiedTripFixtureAttemptProposed',{requestId:body.requestId,status:result.status,
  tripId:result.tripId??null,outcome:result.outcome??null});
}
try{
 for await(const line of createInterface({input:process.stdin})){
  console.log(JSON.stringify(await handle(JSON.parse(line))));
 }
}finally{ledger.close();db.close()}
