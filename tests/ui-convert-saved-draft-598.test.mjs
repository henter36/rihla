import test from 'node:test';
import assert from 'node:assert/strict';
import {conversionWeb,savedForSession} from '../mobile/scripts/date-conversion-web.mjs';
import dates from '../mobile/ui/date-conversion.cjs';

const trip={id:'trip',requestId:'source',revision:2};
const range={start:'2027-06-10',end:'2027-06-12'};
const input={tripId:trip.id,baseRevision:trip.revision,startDate:range.start,endDate:range.end};
function fixture({blocked=false}={}){
 const plan={days:[],intercity:[],lodging:[],unresolved:[]};
 const source={requestId:trip.requestId,tripId:trip.id,baseRevision:trip.revision};
 const flags={dispatchApproved:false,networkExecuted:false,bookingExecuted:false};
 const comparison={status:'date_conversion_projected',source,requestId:'canonical',previous:plan,proposed:plan,
  acceptedEdits:[],review:{conflicts:[],unresolved:[]}};
 const state={...flags,source,requestId:'canonical',receipt:null,snapshotFingerprint:'server-snapshot'};
 let current=trip,receipt,runs=0,approvals=0;
 const bridge={
  readSavedForSource:()=>({trip:current,sourceRequestId:trip.requestId,currentRequestId:current.requestId,dateContext:{requestId:current.requestId}}),
  prepare:()=>({...flags,command:{...input,requestId:'alias'},candidateFingerprint:'server-only',snapshotFingerprint:'other'}),
  lock:()=>state,
  recover:id=>{assert.equal(id,state.requestId);return state},
  async run(body){
   assert.deepEqual(body,{requestId:'canonical',snapshotFingerprint:'server-snapshot'});
   runs++;
   await Promise.resolve();
   return Object.assign(state,{comparison,receipt:{scope:'test'}});
  },
  previewApproval:()=>receipt??{...comparison,status:'date_conversion_approval_preview',canApprove:!blocked,
   blockers:blocked?[{code:'APPOINTMENT_UNRESOLVED'}]:[],previewFingerprint:'seal'},
  approve:({command,previewFingerprint})=>{
   assert.equal(command.requestId,'canonical');
   assert.equal(previewFingerprint,'seal');
   approvals++;
   current={...trip,requestId:'canonical',revision:3};
   receipt={...flags,status:'date_conversion_saved',requestId:'canonical',trip:{id:trip.id,revision:3},previewFingerprint};
   return receipt;
  }
 };
 const host={id:'source',dates:bridge};
 return {route:conversionWeb(host),host,counts:()=>[runs,approvals]};
}

test('lost lock, run and approve responses use GET and never send a second write',async()=>{
 const {route,counts}=fixture(),writes=[];
 const client={
  post:async(path,body)=>{
   const action=path.split('/').at(-1);
   writes.push(action);
   const response=await route.post(action,body);
   assert.doesNotMatch(JSON.stringify(response),/server-only|snapshotFingerprint|previewFingerprint|canonical/);
   if(action==='prepare')return response;
   throw Object.assign(new Error('Lost'),{unverifiedReceipt:true});
  },
  get:path=>route.recover(path.split('/').at(-1))
 };
 let token;
 const result=await dates.compareDates(client,trip,range,key=>{token=key});
 assert.equal(result.allowed,true);
 assert.deepEqual((await dates.acceptDates(client,token)).trip,{id:'trip',revision:3});
 assert.deepEqual(writes,['prepare','lock','run','approve']);
 assert.deepEqual(counts(),[1,1]);
});

test('wrong source, stale revision, injected authority and unreviewed approval are rejected',async()=>{
 const {route,host,counts}=fixture();
 assert.throws(()=>savedForSession({...host,id:'foreign'},trip.id));
 assert.throws(()=>savedForSession(host,trip.id,4));
 await assert.rejects(route.post('prepare',{...input,requestId:'client'}));
 const token=await route.post('prepare',input);
 await assert.rejects(route.post('lock',{...token,grant:{}}));
 await route.post('lock',token);
 await assert.rejects(route.post('approve',token));
 await route.post('prepare',input);
 await assert.rejects(route.post('run',token));
 assert.deepEqual(counts(),[0,0]);
});

test('concurrent comparisons share one run and blockers prevent approval',async()=>{
 const {route,counts}=fixture({blocked:true});
 const token=await route.post('prepare',input);
 await route.post('lock',token);
 const results=await Promise.all([route.post('run',token),route.post('run',token)]);
 assert.ok(results.every(item=>item.allowed===false));
 await assert.rejects(route.post('approve',token));
 assert.deepEqual(counts(),[1,0]);
});

test('manual recovery continues a confirmed lock but never posts again after a receipt',async()=>{
 const {route,counts}=fixture();
 const body=await route.post('prepare',input);
 await route.post('lock',body);
 const writes=[];
 const client={
  get:()=>route.recover(body.token),
  post:(path,data)=>{writes.push(path);return route.post('run',data)}
 };
 const result=await dates.resumeDates(client,body.token);
 assert.equal(result.status,'compared');
 assert.equal((await dates.resumeDates(client,body.token)).status,'compared');
 assert.deepEqual(writes,['/general/dates/run']);
 assert.deepEqual(counts(),[1,0]);
});

test('comparison rows keep repeated labels and stable keys after an unrelated insertion',()=>{
 const rows=['أ','ب','أ'];
 const keys=items=>dates.comparisonRows(items).map(row=>row.key);
 assert.equal(new Set(keys(rows)).size,3);
 assert.deepEqual(keys(['ج',...rows]).slice(1),keys(rows));
});

test('a lost approval and unavailable first read recover the saved revision without a second approval',async()=>{
 const {route,counts}=fixture();
 const {token}=await route.post('prepare',input);
 await route.post('lock',{token});
 await route.post('run',{token});
 let offline=true;
 const client={
  async post(path,body){
   assert.equal(path,'/general/dates/approve');
   await route.post('approve',body);
   throw Object.assign(new Error('lost'),{unverifiedReceipt:true});
  },
  get:()=>{
   if(offline)throw new Error('offline');
   return route.recover(token);
  }
 };
 await assert.rejects(dates.acceptDates(client,token),/offline/);
 offline=false;
 assert.equal((await dates.resumeDates(client,token)).trip.revision,3);
 assert.deepEqual(counts(),[1,1]);
});

test('elapsed conversion survives a lost response without approval or another run',async()=>{
 const {host,route,counts}=fixture();
 let attempts=0;
 host.dates.run=async()=>{
  attempts++;
  throw Object.assign(new Error('private detail'),{code:'REFERENCE_CONVERSION_PERIOD_ENDED'});
 };
 const body=await route.post('prepare',input);
 await route.post('lock',body);
 const ended={status:'period_ended'};
 assert.deepEqual(await route.post('run',body),ended);
 assert.deepEqual(await dates.resumeDates({get:()=>route.recover(body.token)},body.token),ended);
 assert.deepEqual(await route.post('run',body),ended);
 await assert.rejects(route.post('approve',body));
 assert.equal(attempts,1);
 assert.deepEqual(counts(),[0,0]);
 assert.equal(savedForSession(host,trip.id,trip.revision).trip,trip);
 const next=await route.post('prepare',{...input,startDate:'2027-07-10',endDate:'2027-07-12'});
 assert.notEqual(next.token,body.token);
 assert.deepEqual(await route.post('lock',next),{status:'locked'});
});

test('unrelated errors are never presented as an elapsed period',async()=>{
 const {host,route}=fixture();
 host.dates.run=async()=>{throw new Error('offline')};
 const body=await route.post('prepare',input);
 await route.post('lock',body);
 await assert.rejects(route.post('run',body),/offline/);
});
