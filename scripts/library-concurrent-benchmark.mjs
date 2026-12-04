// Actual parallel SQLite connections using worker threads. Synthetic only.
// No production credentials, network, live data, or external dependencies.
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {openPublicIndex,openFixturePublicIndex} from '../server/public-index.mjs';
const now=Date.parse('2027-01-03T12:00:00Z');
const policy={version:1,policies:[{id:'fixture',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic concurrency only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:true}]};
const editor={id:'setup-editor',roles:['library_editor']},approver={id:'setup-approver',roles:['library_approver']};
const accept={decision:'approve',reason:'source_verified'};
const batch=key=>({version:1,venues:[venue(key)],sessions:[]});
function venue(key){return {policyId:'fixture',sourceKey:key,destination:'City',name:'Venue '+key,aliases:[],city:'City',country:'ES',sourceUrl:'https://example.org/culture/'+key,checkedAt:'2027-01-03T00:00:00Z'}}
function summary(name,values,wallMs){
 const a=[...values].sort((a,b)=>a-b),round=x=>Math.round(x*100)/100;
 return {name,operations:a.length,workers:8,wallMs:round(wallMs),medianMs:round(a[Math.floor(a.length/2)]),p95Ms:round(a[Math.ceil(a.length*.95)-1]),maxMs:round(a.at(-1))};
}
if(!isMainThread){
 const {path,phase,index,gate,draftId}=workerData,barrier=new Int32Array(gate);
 let db;
 try{
  db=openPublicIndex(path,policy,{clock:()=>now});
  parentPort.postMessage({ready:true});
  const wait=Atomics.wait(barrier,0,0,20000);if(wait==='timed-out')throw Error('BARRIER_TIMEOUT');
  const who={id:'editor-'+index,roles:['library_editor']},reviewer={id:'approver-'+index,roles:['library_approver']},timings=[],outcomes=[];
  function op(fn){
   const start=performance.now();
   try{const r=fn();outcomes.push({status:r.status??'ok',id:r.id??null})}catch(e){outcomes.push({status:'error',code:e.code??e.message})}
   finally{timings.push(performance.now()-start)}
  }
  if(phase==='stage')op(()=>db.stageDraft(who,batch('shared')));
  else if(phase==='approve')op(()=>db.decideDraft(reviewer,draftId,accept));
  else if(phase==='mixed'){
   for(let j=0;j<12;j++){
    if(index%2===0){
     op(()=>{const r=db.listCatalog(who,{kind:'venue',query:'Venue',limit:25});assert.ok(r.total>=2001);return r});
     op(()=>{const r=db.lookup('City',{startDate:'2027-01-04',endDate:'2027-01-04'});assert.ok(r.venues.length<=50);return r});
    }else{
     op(()=>{const r=db.stageDraft(who,batch('worker-'+index+'-'+j));assert.equal(r.status,'pending');return r});
     const draft=outcomes.at(-1);
     if(draft.status==='pending')op(()=>db.decideDraft(reviewer,draft.id,accept));
    }
   }
  }else throw Error('UNKNOWN_PHASE');
  db.close();db=null;parentPort.postMessage({outcomes,timings});
 }catch(e){parentPort.postMessage({fatal:e.code??e.message})}finally{db?.close()}
}else{
 const root=mkdtempSync(join(tmpdir(),'rihla-concurrent-')),path=join(root,'index.sqlite');let db;
 async function phase(name,draftId){
  const gate=new SharedArrayBuffer(4),barrier=new Int32Array(gate),workers=[],results=[],ready=[];
  let timer;
  try{
   for(let index=0;index<8;index++){
    const w=new Worker(new URL(import.meta.url),{workerData:{path,phase:name,index,gate,draftId}});workers.push(w);
    let markReady,complete,fail;
    ready.push(new Promise((resolve,reject)=>{markReady=resolve;w.once('error',reject);w.once('exit',code=>{if(code!==0)reject(Error('worker exit '+code))})}));
    const done=new Promise((resolve,reject)=>{complete=resolve;fail=reject});done.catch(()=>{});results.push(done);
    w.on('message',m=>{if(m.ready)markReady();else if(m.fatal){markReady();fail(Error(m.fatal))}else complete(m)});
    w.once('error',fail);w.once('exit',code=>{if(code!==0)fail(Error('worker exit '+code));else fail(Error('worker exited before result'))});
   }
   await Promise.race([Promise.all(ready),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('workers not ready')),25000)})]);clearTimeout(timer);
   const start=performance.now();Atomics.store(barrier,0,1);Atomics.notify(barrier,0,8);
   const all=await Promise.race([Promise.all(results),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('phase timeout '+name)),60000)})]);clearTimeout(timer);
   const metric=summary(name,all.flatMap(x=>x.timings),performance.now()-start);
   console.log('RIHLA_LIBRARY_CONCURRENT '+JSON.stringify(metric));
   return {outcomes:all.flatMap(x=>x.outcomes),metric};
  }finally{clearTimeout(timer);await Promise.allSettled(workers.map(w=>w.terminate()))}
 }
 try{
  db=openFixturePublicIndex(path,policy,{clock:()=>now});
  for(let i=0;i<2000;i+=200)db.importBatch({version:1,venues:Array.from({length:200},(_,j)=>venue('seed-'+(i+j))),sessions:[]});
  db.close();db=openPublicIndex(path,policy,{clock:()=>now});
  const stage=await phase('stage');
  assert.equal(stage.outcomes.filter(x=>x.status==='pending').length,1);
  assert.equal(stage.outcomes.filter(x=>x.status==='already_pending').length,7);
  assert.equal(db.listDrafts(approver).length,1);
  const approved=await phase('approve',stage.outcomes.find(x=>x.status==='pending').id);
  assert.equal(approved.outcomes.filter(x=>x.status==='approved').length,1);
  assert.equal(approved.outcomes.filter(x=>x.code==='INDEX_DRAFT_UNAVAILABLE').length,7);
  assert.equal(db.listCatalog(editor).total,2001);
  const mixed=await phase('mixed');
  assert.equal(mixed.outcomes.length,192);
  assert.equal(mixed.outcomes.filter(x=>x.status==='error').length,0,JSON.stringify(mixed.outcomes.filter(x=>x.status==='error')));
  assert.equal(mixed.outcomes.filter(x=>x.status==='approved').length,48);
  assert.equal(db.listCatalog(editor).total,2049);
  assert.equal(db.listDrafts(approver).length,0);
  const audit=db.reviewHistory({id:'audit',roles:['library_audit']});
  assert.equal(audit.filter(x=>x.action==='approved').length,49);
  assert.equal(audit.filter(x=>x.action==='staged').length,49);
  console.log('RIHLA_LIBRARY_CONCURRENT_SUMMARY '+JSON.stringify({synthetic:true,workers:8,operations:208,finalInventory:2049,duplicateDraftsPrevented:7,duplicateApprovalsPrevented:7,unexpectedErrors:0,parallelConnections:true,productionSla:false,phases:[stage.metric,approved.metric,mixed.metric]}));
 }finally{db?.close();rmSync(root,{recursive:true,force:true})}
}
