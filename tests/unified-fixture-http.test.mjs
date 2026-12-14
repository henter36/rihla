import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {initializeGenerationJobMetadata} from '../server/generation-job-store.mjs';
import {createUnifiedFixtureHttp} from '../server/unified-fixture-http.mjs';
import {assertSchema} from './contract-response-check.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-fixture-transport.json',import.meta.url),'utf8'));
const now=Date.parse('2026-12-14T12:00:00Z');
const prefix='/unified-trip-fixture';
async function setup(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE owned_trips(id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(owner_id,id));
 CREATE TABLE owned_attempts(owner_id TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('started','draft_ready','blocked','saved')),PRIMARY KEY(owner_id,id));`);
 initializeGenerationJobMetadata(db);
 const trusted={request:structuredClone(sample.request),selectedPlaces:[],protectedBookings:[],fixedAppointments:[]};
 let calls=0,live=true,allowed=true;
 const scope={authorized:()=>live,assertLive(){if(!live)throw Object.assign(new Error('SESSION_NOT_LIVE'),{code:'SESSION_NOT_LIVE'})}};
 const model={schemaVersion:1,result:'flexible',plan:structuredClone(sample.draftReady.outcome.plan),uncertainties:[],question:null};
 const config={db,scope,clock:()=>now,referenceFixtures:true,readAuthorizedContext:id=>allowed&&id===trusted.request.requestId?trusted:null,
  readObservations:()=>[],fetcher:async()=>{calls++;return {ok:true,json:async()=>({status:'completed',output:[
   {type:'message',content:[{type:'output_text',text:JSON.stringify(model)}]}]})}}};
 async function open(ownerId){
  const handler=createUnifiedFixtureHttp({...config,ownerId});
  const server=createServer(handler);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  return async (path,body)=>{
   const result=await fetch(base+prefix+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   assert.equal(result.headers.get('cache-control'),'no-store');
   return {status:result.status,body:await result.json()};
  };
 }
 return {open,trusted,db,calls:()=>calls,deny:()=>{allowed=false},logout:()=>{live=false},config};
}
test('five proposed HTTP operations execute through the attempt ledger and saved owner record',async t=>{
 const f=await setup(t),a=await f.open('fixture-A');
 assert.deepEqual(await a('/trips'),{status:200,body:{trips:[]}});
 assert.deepEqual(await a('/recover',sample.request),{status:404,body:{error:'NOT_FOUND'}});
 const started=await a('/requests',sample.request);
 assert.equal(started.status,200);
 const draft=started.body;
 assertSchema('UnifiedTripFixtureAttemptProposed',draft);
 assert.equal(draft.status,'draft_ready');
 assert.deepEqual(await a('/recover',sample.request),started);
 const save={...sample.save,draftId:draft.outcome.draftId,resultRevision:draft.outcome.revision};
 const saved=await a('/save',save);
 assert.equal(saved.status,200);
 assertSchema('UnifiedTripSavedProposed',saved.body);
 assert.equal(saved.body.id,draft.tripId);
 assert.deepEqual(await a('/save',save),saved);
 assert.deepEqual(await a('/trips/'+draft.tripId),saved);
 const list=await a('/trips');
 assertSchema('UnifiedTripFixtureListProposed',list.body);
 assert.deepEqual(list.body.trips,[{id:draft.tripId,revision:1,kind:'flexible',
  destination:saved.body.context.destination,timing:saved.body.timing}]);
 assert.deepEqual((await a('/recover',sample.request)).body,{requestId:sample.request.requestId,status:'saved',tripId:draft.tripId,outcome:null});
 assert.equal(f.calls(),1);
 assert.ok(!JSON.stringify(saved.body).includes(sample.request.authorizationRef));
 const b=await f.open('fixture-B');
 assert.deepEqual(await b('/trips/'+draft.tripId),{status:404,body:{error:'NOT_FOUND'}});
 assert.deepEqual(await b('/trips'),{status:200,body:{trips:[]}});
 assert.deepEqual(await b('/save',save),{status:409,body:{error:'REQUEST_CONFLICT'}});
});
test('invalid, unauthorized, stale and unsupported operations return closed errors without dispatch',async t=>{
 const f=await setup(t),a=await f.open('fixture-A');
 assert.deepEqual(await a('/requests',{...sample.request,secret:'private'}),{status:400,body:{error:'INVALID_REQUEST'}});
 assert.deepEqual(await a('/requests',{...sample.request,authorizationRef:'invented'}),{status:403,body:{error:'CONTEXT_NOT_AUTHORIZED'}});
 assert.deepEqual(await a('/bookings',{}),{status:404,body:{error:'NOT_FOUND'}});
 assert.equal(f.calls(),0);
 const {body:draft}=await a('/requests',sample.request);
 const save={...sample.save,draftId:draft.outcome.draftId,resultRevision:draft.outcome.revision};
 f.trusted.request.context.messages=[{text:'Changed synthetic context'}];
 assert.deepEqual(await a('/requests',f.trusted.request),{status:409,body:{error:'REQUEST_CONFLICT'}});
 f.trusted.request=structuredClone(sample.request);
 f.deny();
 assert.deepEqual(await a('/save',save),{status:403,body:{error:'CONTEXT_NOT_AUTHORIZED'}});
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,0);
 f.logout();
 assert.deepEqual(await a('/trips'),{status:401,body:{error:'SESSION_NOT_LIVE'}});
 assert.equal(f.calls(),1);
 assert.throws(()=>createUnifiedFixtureHttp({...f.config,ownerId:'fixture-A',referenceFixtures:false}),{code:'FIXTURE_ACCESS_REQUIRED'});
});
