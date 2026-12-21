import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDatedRestartTestServer} from '../server/device-fixture.mjs';
import {openBackgroundProofDatabase} from '../server/unified-fixture-database.mjs';

const script=new URL('../scripts/dated-restart-fixture.mjs',import.meta.url);
const data=new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url);
const {draft,save}=JSON.parse(readFileSync(data,'utf8'));
const saved={...draft,status:'saved'};
const root='/unified-dated-destination-fixture';
const requestPath='/requests/'+save.requestId;
const stage={requestId:save.requestId};

function sandbox(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-http-restart-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return dir;
}
function ledger(dir){
 const db=openBackgroundProofDatabase(dir,{testOnly:true,reopen:true});
 try{
  db.exec('PRAGMA query_only=ON');
  return {attempts:db.prepare('SELECT * FROM owned_attempts').all(),
   drafts:db.prepare('SELECT * FROM owned_generation_drafts').all(),
   trips:db.prepare('SELECT * FROM owned_trips').all()};
 }finally{db.close()}
}
async function withServer(dir,mode,check){
 const child=fork(script,[mode,dir],{execArgv:[],timeout:30000});
 const exited=once(child,'exit');
 try{
  const [{port,token}]=await Promise.race([once(child,'message'),exited.then(()=>[{port:null}])]);
  assert.ok(Number.isInteger(port)&&port>0);
  const base='http://127.0.0.1:'+port;
  const health=await (await fetch(base+'/health')).json();
  assert.equal(health.database,'temporary-proof');
  assert.equal(health.openaiConfigured,false);
  async function request(path,status,body,credential=token){
   const headers={Authorization:'Bearer '+credential,'Content-Type':'application/json'};
   const response=await fetch(base+path,{headers,method:body===undefined?'GET':'POST',body:JSON.stringify(body)});
   assert.equal(response.status,status,path);
   assert.equal(response.headers.get('cache-control'),'no-store');
   return response.json();
  }
  // The web client probes both native lists on every new connection.
  assert.deepEqual(await request('/trips',200),[]);
  assert.deepEqual(await request('/me/trips',200),{trips:[]});
  const call=(path,...args)=>request(root+path,...args);
  await check(call,token);
  return token;
 }finally{
  if(child.connected){child.disconnect()}
  const [code]=await exited;
  assert.equal(code,0);
 }
}
test('two HTTP restarts recover by request and reopen the saved itinerary under fresh credentials',async t=>{
 const dir=sandbox(t);
 const first=await withServer(dir,'--create',async call=>{
  assert.deepEqual(await call('/requests',200,stage),draft);
  assert.deepEqual(await call('/trips',200),{trips:[]});
 });
 const staged=ledger(dir);
 assert.equal(staged.drafts.length,1);
 assert.equal(staged.attempts.length,1);
 const second=await withServer(dir,'--reopen',async(call,token)=>{
  assert.ok(first!==token);
  assert.deepEqual(await call(requestPath,401,undefined,first),{error:'SESSION_NOT_LIVE'});
  assert.deepEqual(await call(requestPath,200),draft);
  assert.deepEqual(await call('/requests',409,stage),{error:'REQUEST_CONFLICT'});
  assert.deepEqual(ledger(dir),staged);
  assert.deepEqual(await call('/save',200,save),saved);
 });
 const committed=ledger(dir);
 assert.equal(committed.drafts.length,0);
 assert.equal(committed.attempts.length,1);
 assert.equal(committed.trips.length,1);
 await withServer(dir,'--reopen',async(call,token)=>{
  assert.ok(token!==first&&token!==second);
  assert.deepEqual(await call('/trips',401,undefined,second),{error:'SESSION_NOT_LIVE'});
  assert.deepEqual(await call(requestPath,200),saved);
  const {trips}=await call('/trips',200);
  assert.equal(trips.length,1);
  assert.equal(trips[0].id,draft.tripId);
  assert.equal(trips[0].readiness,'conditional');
  assert.deepEqual(await call('/trips/'+trips[0].id,200),saved);
  assert.deepEqual(await call('/save',200,save),saved);
 });
 assert.deepEqual(ledger(dir),committed);
});
test('restart proof is explicit and never creates a missing database in reopen mode',t=>{
 const directory=sandbox(t);
 const denied={code:'BACKGROUND_PROOF_FIXTURE_REQUIRED'};
 assert.throws(()=>createDatedRestartTestServer({directory,reopen:false}),denied);
 assert.throws(()=>createDatedRestartTestServer({directory,testOnly:true}),denied);
 assert.throws(()=>createDatedRestartTestServer({directory,testOnly:true,reopen:true}),{code:'ENOENT'});
 const fresh=createDatedRestartTestServer({directory,testOnly:true,reopen:false});
 try{
  assert.equal(fresh.host,'127.0.0.1');
  assert.throws(()=>createDatedRestartTestServer({directory,testOnly:true,reopen:false}),{code:'EEXIST'});
 }finally{fresh.cleanup()}
});

test('two web processes sharing the same draft save once and reopen the identical receipt',async t=>{
 const dir=sandbox(t);
 await withServer(dir,'--create',async(first,firstToken)=>{
  assert.deepEqual(await first('/requests',200,stage),draft);
  await withServer(dir,'--reopen',async(second,secondToken)=>{
   assert.ok(firstToken!==secondToken);
   assert.deepEqual(await second(requestPath,200),draft);
   const before=ledger(dir);
   assert.deepEqual(await second('/save',401,save,firstToken),{error:'SESSION_NOT_LIVE'});
   assert.deepEqual(await first('/save',401,save,secondToken),{error:'SESSION_NOT_LIVE'});
   assert.deepEqual(ledger(dir),before);
   const replies=await Promise.all([first('/save',200,save),second('/save',200,save)]);
   assert.deepEqual(replies,[saved,saved]);
  });
 });
 const committed=ledger(dir);
 assert.equal(committed.attempts.length,1);
 assert.equal(committed.drafts.length,0);
 assert.equal(committed.trips.length,1);
 await withServer(dir,'--reopen',async call=>{
  const {trips}=await call('/trips',200);
  assert.equal(trips.length,1);
  assert.equal(trips[0].id,draft.tripId);
  assert.deepEqual(await call('/trips/'+trips[0].id,200),saved);
  assert.deepEqual(await call(requestPath,200),saved);
 });
 assert.deepEqual(ledger(dir),committed);
});
