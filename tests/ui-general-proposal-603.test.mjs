import test from 'node:test';
import assert from 'node:assert/strict';
import {propose} from '../mobile/ui/general-proposal.cjs';
import {modelDetails} from '../mobile/scripts/general-model-details.mjs';

test('preview gaps never finalize; a lost response only reads the bound request',async()=>{
 const input={destination:'مسقط'},binding={id:'b'},calls=[];
 const session={
  preview:async()=>({status:'needs_contract',locked:false}),
  run:async(value,b)=>{assert.equal(value,input);assert.equal(b,binding);calls.push('run');throw Object.assign(new Error('lost'),{unverifiedReceipt:true})},
  recover:async()=>{calls.push('read');return {status:'completed'}}
 };
 assert.equal((await propose(session,input)).status,'needs_contract');
 session.preview=async()=>({status:'preview',binding,locked:false,contractGaps:[]});
 assert.equal((await propose(session,input)).status,'completed');
 assert.deepEqual(calls,['run','read']);
});
test('show all cited HTTPS sources once per subject without quotes or an invented verification',()=>{
 const citations=['https://a.invalid','https://b.invalid','https://a.invalid','mailto:unsafe@example.invalid','https://x:y@c.invalid'].map(url=>({url,quote:'secret'}));
 const visit={title:'متحف',hours:{citations},openingStart:0,price:{amount:0,currency:'SAR'}};
 const day={id:'day',visits:[visit],legs:[],preliminaryOptions:[]};
 const journey={dayBindings:[],lodging:[],intercity:[]};
 const [details]=modelDetails({days:[day],journey});
 assert.deepEqual(details.entries,[{title:'متحف',lines:['يفتح 00:00','0 SAR'],sources:['https://a.invalid/','https://b.invalid/']}]);
});

import {operatorSession} from '../mobile/scripts/general-operator-session.mjs';
test('operator port rejects substitution and never resends after an uncertain attempt',async()=>{
 const id='2a332c85-0d71-4116-ad2c-f64e0ade5540';
 const input={requestId:id,destination:'مسقط'},binding={requestId:id,runId:'run',hash:'approved'};
 let calls=0,state={requestId:id,mode:'operator',runId:'run',status:'session_open',locked:false};
 const port=await operatorSession({id,recover:async()=>state,
  preview:async()=>({...state,status:'preview',binding}),
  finalize:async()=>{state={...state,status:'preview_locked',locked:true,binding,receipt:null};return state},
  run:async()=>{calls++;state={...state,status:'unknown_outcome',receipt:{receiptId:'claimed'}};throw new Error('uncertain')}
 });
 await port.preview(input);
 await assert.rejects(port.finalize({input:{...input,destination:'دبي'},binding}));
 await port.finalize({input,binding});
 const body={requestId:id,binding};
 await assert.rejects(port.run({...body,approved:true}));
 await assert.rejects(port.run(body),/uncertain/);
 assert.equal(await port.run(body),state);
 assert.equal(calls,1);
 state={...state,mode:'rehearsal'};
 await assert.rejects(port.recover());
});

import {ownerSession} from '../mobile/scripts/general-owner.mjs';
test('owner launcher never allocates a replacement or saves another request',async()=>{
 const id='request',binding={key:'bound'},state={requestId:id,mode:'operator'};
 const calls=[];
 const api={createSession:()=>{calls.push('new');return state},
  recover:key=>{calls.push(['read',key]);return state},
  result:key=>{calls.push(['result',key])},
  trips:{save:(key,b)=>calls.push(['save',key,b]),get:key=>calls.push(['get',key]),
   previewEdit:c=>calls.push(['preview',c]),approveEdit:(c,h)=>calls.push(['approve',c,h])}};
 const access={forOwner:owner=>{assert.equal(owner,'owner');return api}};
 await assert.rejects(ownerSession(access,'owner','other'));
 const session=await ownerSession(access,'owner',id);
 await session.result();
 await session.trips.save(binding);
 await session.trips.detail('trip');
 await session.trips.preview('command');
 await session.trips.approve('command','hash');
 assert.deepEqual(calls,[['read','other'],['read',id],['result',id],['save',id,binding],['get','trip'],['preview','command'],['approve','command','hash']]);
});

import {canonical,resumable} from '../mobile/ui/general-identity.cjs';
import {proposalState} from '../mobile/ui/general-proposal.cjs';
test('a reopened lock needs an explicit gesture, a failed preflight read consumes no attempt',async()=>{
 const id='9a340b81-aa26-4a86-b0bc-cb8b64f151b8',runId='run';
 const binding={requestId:id,runId,requestFingerprint:'body'};
 let state={mode:'operator',status:'preview_locked',locked:true,receipt:null,...binding,binding};
 let fail=false,calls=0;
 const port=await operatorSession({id,recover:async()=>{
  if(fail)throw new Error('unavailable');
  return state;
 },run:async()=>{
  calls++;
  state={...state,status:'unknown_outcome',receipt:{receiptId:'used'}};
  return state;
 }});
 assert.ok(resumable(await proposalState(port,null,'read')));
 assert.equal(calls,0);
 fail=true;
 await assert.rejects(port.run({requestId:id,binding}),/unavailable/);
 fail=false;
 await Promise.all([port.run({requestId:id,binding}),port.run({requestId:id,binding})]);
 assert.equal(calls,1);
 assert.equal(resumable(state),false);
 assert.equal(resumable({...state,status:'completed'}),false);
 assert.equal(resumable({...state,status:'preview_locked'}),false);
 assert.equal(canonical(state,'unrelated'),false);
 assert.equal(canonical({...state,runId:'other'},'body'),false);
 assert.equal(canonical(state,'body'),true);
});
