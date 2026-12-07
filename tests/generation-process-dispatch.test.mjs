import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {readGenerationStatus} from '../server/generation-job-status.mjs';

const run=promisify(execFile);
const requestId='11111111-1111-4111-8111-111111111111';
const now=Date.parse('2027-01-01T00:00:00Z');
const ownerId='owner_A';
const storeUrl=new URL('../server/owned-store.mjs',import.meta.url).href;
const generationUrl=new URL('../server/itinerary-generation.mjs',import.meta.url).href;
const dispatchUrl=new URL('../server/generation-queue-dispatch.mjs',import.meta.url).href;
function raw(){
 return {requestId,destination:'City',startDate:'2027-01-02',endDate:'2027-01-02',planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date:'2027-01-02',title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true};
}
const worker=`
import {openOwnedStore} from ${JSON.stringify(storeUrl)};
import {createItineraryGeneration} from ${JSON.stringify(generationUrl)};
import {createGenerationQueueDispatch} from ${JSON.stringify(dispatchUrl)};
const [path,ownerId,now,mode,id]=process.argv.slice(1);
const clock=()=>Number(now);
const store=openOwnedStore(path,{ownerId,clock});
let calls=0;
try{
 if(mode==='interrupt'){
  if(!store.takeGenerationQueue(id))throw Error('No queued work');
  process.exit(0);
 }
 const generation=createItineraryGeneration({store,clock,durableDrafts:true,researcher:async()=>{
  calls++;
  return {activities:[],preview:{trip:{days:[]}}};
 }});
 const dispatch=createGenerationQueueDispatch({store,generation});
 const result=await dispatch.tick();
 const draft=generation.jobStatus(id)?.status==='draft_ready'?generation.read(id):null;
 console.log(JSON.stringify({status:result.status,calls,fixedStart:draft?.trip.days[0].activities[0].start??null}));
}finally{store.close()}
`;
async function child(path,mode,owner=ownerId){
 const {stdout}=await run(process.execPath,['--input-type=module','-e',worker,path,owner,String(now),mode,requestId],{timeout:20000});
 return mode==='interrupt'?null:JSON.parse(stdout);
}
test('independent processes dispatch the same accepted job at most once and recover the same fixed appointment',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-process-dispatch-')),path=join(dir,'db.sqlite');
 const store=openOwnedStore(path,{ownerId,clock:()=>now});
 try{
  store.acceptGenerationQueue(raw());
  const workers=await Promise.all([child(path,'dispatch'),child(path,'dispatch')]);
  assert.equal(workers.reduce((n,w)=>n+w.calls,0),1);
  assert.equal(workers.filter(w=>w.status==='draft_ready').length,1);
  assert.ok(workers.some(w=>['idle','not_taken'].includes(w.status)));
  assert.equal(workers.find(w=>w.status==='draft_ready').fixedStart,840);
  assert.equal(readGenerationStatus(store,requestId).status,'draft_ready');
  assert.deepEqual(await child(path,'dispatch','owner_B'),{status:'idle',calls:0,fixedStart:null});
  assert.deepEqual(await child(path,'dispatch'),{status:'idle',calls:0,fixedStart:840});
 }finally{store.close();rmSync(dir,{recursive:true,force:true})}
});
test('process exits immediately after durable handoff: another worker does not silently replay an unknown outcome',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-process-interrupt-')),path=join(dir,'db.sqlite');
 const store=openOwnedStore(path,{ownerId,clock:()=>now});
 try{
  store.acceptGenerationQueue(raw());
  await child(path,'interrupt');
  assert.equal(readGenerationStatus(store,requestId).status,'unknown_outcome');
  assert.deepEqual(await child(path,'dispatch'),{status:'idle',calls:0,fixedStart:null});
  assert.deepEqual(store.acceptGenerationQueue(raw()),{created:false,queued:false});
  assert.equal(readGenerationStatus(store,requestId).status,'unknown_outcome');
 }finally{store.close();rmSync(dir,{recursive:true,force:true})}
});
