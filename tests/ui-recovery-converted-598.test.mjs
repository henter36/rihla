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
