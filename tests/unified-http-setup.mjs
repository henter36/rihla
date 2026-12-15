import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {initializeGenerationJobMetadata} from '../server/generation-job-store.mjs';
import {createUnifiedFixtureHttp} from '../server/unified-fixture-http.mjs';
const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-fixture-transport.json',import.meta.url),'utf8'));
const now=Date.parse('2026-12-14T12:00:00Z');
const prefix='/unified-trip-fixture';
async function setup(t,scenario){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE owned_trips(id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(owner_id,id));
 CREATE TABLE owned_attempts(owner_id TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('started','draft_ready','blocked','saved')),PRIMARY KEY(owner_id,id));`);
 initializeGenerationJobMetadata(db);
 const trusted={request:structuredClone(scenario?.request??sample.request),selectedPlaces:[],protectedBookings:[],fixedAppointments:[]};
 let calls=0,live=true,allowed=true;
 const scope={authorized:()=>live,assertLive(){if(!live)throw Object.assign(new Error('SESSION_NOT_LIVE'),{code:'SESSION_NOT_LIVE'})}};
 const model=scenario?.model??{schemaVersion:1,result:'flexible',plan:structuredClone(sample.draftReady.outcome.plan),uncertainties:[],question:null};
 const config={db,scope,clock:()=>now,referenceFixtures:true,taskVersion:model.schemaVersion,readAuthorizedContext:id=>allowed&&id===trusted.request.requestId?trusted:null,
  readObservations:()=>[],fetcher:async()=>{calls++;return {ok:true,json:async()=>({status:'completed',output:[
   {type:'message',content:[{type:'output_text',text:JSON.stringify(model)}]}]})}}};
 async function open(ownerId){
  const handler=createUnifiedFixtureHttp({...config,ownerId});
  const server=createServer(handler);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  return async (path,body,signal)=>{
   const options=body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)};
   const result=await fetch(base+prefix+path,{...options,signal});
   assert.equal(result.headers.get('cache-control'),'no-store');
   return {status:result.status,body:await result.json()};
  };
 }
 return {open,trusted,db,calls:()=>calls,deny:()=>{allowed=false},logout:()=>{live=false},config};
}
function madridSevillaScenario(){
 const v28=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-v28-suggested-trip.json',import.meta.url),'utf8'));
 const plan=structuredClone(v28.draftReady.outcome.plan);
 delete plan.suggestedDates.source;
 const days=JSON.parse(JSON.stringify(plan.suggestedProgram.referencePlan.days,(key,value)=>{
  if(['readiness','cost','costEvidence','alternatives'].includes(key)){return undefined}
  if(value&&typeof value==='object'&&Object.hasOwn(value,'verification')){return {basis:value.basis,citations:[]}}
  return value;
 }));
 plan.suggestedProgram={days};
 return {request:v28.request,model:{schemaVersion:2,result:'flexible',plan,uncertainties:[],question:null},v28};
}

export {setup,sample,prefix,madridSevillaScenario};
