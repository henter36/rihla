import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionTrips} from '../mobile/scripts/general-session-trips.mjs';
import {ownerSession,tripsForRequest} from '../mobile/scripts/general-owner.mjs';

test('a locked owner session reads only its request and never retries a damaged archive globally',async()=>{
 const requestId='selected',selected={requestId,id:'trip'},calls=[];
 const trips={
  list(){assert.fail('the unrelated archive must not be opened')},
  listForRequest(id){calls.push(id);return [selected]},
 };
 const api={recover:async()=>({requestId,mode:'operator',locked:true}),trips};
 const session=await ownerSession({forOwner:()=>api},'owner',requestId,true);
 assert.deepEqual(session.trips.list(),[selected]);
 assert.deepEqual(calls,[requestId]);
 trips.listForRequest=()=>{throw new Error('selected archive unavailable')};
 assert.throws(()=>session.trips.list(),/selected archive unavailable/);
});

test('the older operator and the private checker cannot take the first unrelated trip',()=>{
 const selected={requestId:'selected',id:'trip'};
 const trips={list:()=>[{requestId:'other',id:'unrelated'},selected]};
 assert.deepEqual(tripsForRequest(trips,'selected'),[selected]);
 assert.deepEqual(tripsForRequest(trips,'missing'),[]);
});

test('the web list follows the verified canonical request after the session opens',async()=>{
 const calls=[];
 const host={id:'initial',trips:{list(id){calls.push(id);return []}}};
 const view=sessionTrips(host);
 host.id='canonical';
 assert.deepEqual(await view.list(),{trips:[]});
 assert.deepEqual(calls,['canonical']);
});
