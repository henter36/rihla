import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ownerSession} from '../mobile/scripts/general-owner.mjs';
import {operatorSession} from '../mobile/scripts/general-operator-session.mjs';

async function open({strategy='traveler_answer',status='completed',deny=false}={}){
 const requestId=randomUUID(),runId=randomUUID(),reads=[];
 const api={
  recover:()=>({mode:'operator',requestId,runId,status,locked:true,taskIdentity:{strategy}}),
  readSavedForSource:(...args)=>{
   reads.push(args);
   if(deny)throw new Error('unavailable');
   return {sourceRequestId:args[0]};
  },
  trips:{get:()=>assert.fail('unscoped detail'),list:()=>assert.fail('unscoped list')}
 };
 const session=await ownerSession({forOwner:()=>api},'owner',requestId,false);
 return {host:await operatorSession(session),requestId,reads};
}
test('completed answer recovery binds the source on Node without the dates adapter',async()=>{
 const {host,requestId,reads}=await open();
 assert.equal(host.dates,undefined);
 const trip=randomUUID();
 assert.deepEqual(host.readSaved(trip,4),{sourceRequestId:requestId});
 assert.deepEqual(reads,[[requestId,trip,4]]);
});
test('source read failures do not fall back to general trip lookup',async()=>{
 const {host,reads}=await open({deny:true});
 assert.throws(()=>host.readSaved(randomUUID()),/unavailable/);
 assert.equal(reads.length,1);
});
test('V4 and unresolved sessions do not expose the projected source reader',async()=>{
 for(const setup of [{strategy:'general_v4'},{status:'unknown_outcome'}]){
  const {host,reads}=await open(setup);
  assert.equal(host.readSaved,null);
  assert.deepEqual(reads,[]);
 }
});

import {optionEdit,changeAnswer} from '../mobile/scripts/traveler-answer-session.mjs';
import generalWeb from '../mobile/ui/general-host.cjs';

test('conversion during model lookup stops both option operations before the adapter',async()=>{
 for(const approve of [false,true]){
  let calls=0;
  const count=()=>{calls++};
  const host={id:'source',trips:{preview:count,approve:count}};
  const command={tripId:'trip',kind:'select_travel',baseRevision:4};
  const body=approve?{command,previewFingerprint:'reviewed'}:command;
  const current={requestId:host.id,view:{costSummary:{scope:'selected_listed_items_only'}}};
  const model=async()=>({...current,readOnly:true});
  await assert.rejects(optionEdit(host,model,approve,body),{status:403});
  assert.equal(calls,0);
  await optionEdit(host,async()=>current,approve,body);
  assert.equal(calls,1);
 }
});

test('a read-only visit cannot reach the preview even when a choice is present',async()=>{
 let calls=0;
 const trips={preview:()=>{calls++}};
 const current={id:'trip',readOnly:true,revision:4,choices:[{id:'visit',delta:15,proposedStart:600}]};
 await assert.rejects(changeAnswer(trips,current,'approve',{activityId:'visit',baseRevision:4,delta:15}),{status:403});
 assert.equal(calls,0);
});

test('another window can convert a draft after recovery starts',async()=>{
 const mode=process.env.EXPO_PUBLIC_RIHLA_APP_MODE;
 process.env.EXPO_PUBLIC_RIHLA_APP_MODE='traveler-general';
 try{
  const state={mode:'operator',requestId:'source',runId:'run',locked:true,recoveryOnly:true,travelerAnswer:true};
  let trips=[{requestId:'source'}];
  const host={location:{origin:'http://127.0.0.1:3000'},fetch:async url=>({
   ok:true,json:async()=>url.endsWith('/general/sessions')?state:{trips}
  })};
  const source=await generalWeb.openGeneralWebSource(host);
  assert.equal(source.recoveredOriginal,false);
  trips=[{requestId:'other',readOnly:true}];
  await source.get('/me/trips');
  assert.equal(source.recoveredOriginal,false);
  trips=[{requestId:'source',readOnly:true}];
  await source.get('/me/trips');
  assert.equal(source.recoveredOriginal,true);
 }finally{
  if(mode===undefined)delete process.env.EXPO_PUBLIC_RIHLA_APP_MODE;
  else process.env.EXPO_PUBLIC_RIHLA_APP_MODE=mode;
 }
});

test('source conversion between preview and dispatch prevents persistence',async()=>{
 const requestId=randomUUID();
 let converted=false,calls=0;
 const api={
  recover:()=>({mode:'operator',requestId,locked:true,taskIdentity:{strategy:'traveler_answer'}}),
  trips:{
   listForRequest:id=>[{requestId:converted?'converted':id}],
   previewEdit:()=>{converted=true},
   approveEdit:()=>{calls++},save:()=>{calls++}
  }
 };
 const {trips}=await ownerSession({forOwner:()=>api},'owner',requestId,false,true);
 trips.preview({});
 assert.throws(()=>trips.approve({},'preview'),{status:403});
 assert.throws(()=>trips.save({requestId}),{status:403});
 assert.equal(calls,0);
});
