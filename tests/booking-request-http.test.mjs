import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {createBookingRecipientDirectory} from '../server/booking-recipient-directory.mjs';
import {createBookingMessageCrypto} from '../server/booking-message-crypto.mjs';
import {assertSchema} from './contract-response-check.mjs';
const now=Date.UTC(2027,0,1,8),date='2027-01-15';
const entry={id:'venue',serviceId:'dinner',serviceName:'Dinner',serviceType:'restaurant',currency:'EUR',email:'venue@example.invalid',placeId:'verified_place',sourceUrl:'https://example.invalid/contact',verifiedAt:new Date(now).toISOString(),approved:true,activityTitles:['Dinner']};
const trip={id:'trip1',revision:1,routes:[],days:[{id:'d1',date,zone:'Europe/Madrid',start:540,end:1320,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[{id:'dinner',title:'Dinner',place:'Venue',start:1140,duration:60}]}]};
const draft={activityId:'dinner',tripRevision:1,date,minute:1140,windowStart:1140,windowEnd:1140,party:2,maxPrice:{minor:0,currency:'EUR'},basedOnRequestId:null};
async function setup(t,enabled=true){
 const crypto=createBookingMessageCrypto({activeKeyId:'v1',keys:new Map([['v1',Buffer.alloc(32,1)]])});
 let sends=0;
 const fixture=createOwnedSessionFixture({planningClock:()=>now,sessionClock:()=>now,privacyClock:()=>now,booking:{directory:createBookingRecipientDirectory({entries:[entry],clock:()=>now}),messageCrypto:crypto,canSend:()=>enabled,dispatch:async({store,request})=>{
  const claimed=store.beginBookingDispatch(request.id,{expectedRevision:request.revision,attemptId:'synthetic-attempt'});
  store.archiveBookingMessage({requestId:request.id,messageKey:'a'.repeat(64),direction:'sent',subject:'Reservation',text:'Synthetic email',language:'en'});
  sends++;
  return store.recordBookingDispatch(request.id,{expectedRevision:claimed.revision,attemptId:claimed.attemptId,outcome:'sent'});
 }}});
 t.after(async()=>{if(fixture.server.listening){await new Promise(r=>fixture.server.close(r))}fixture.cleanup();crypto.close()});
 const [a,b]=fixture.accounts;
 fixture.inspectOwner(a.id,store=>{
  store.create(trip);
 });
 // Place confirmation uses the existing public fixture path/store method;
 // seed the verified station through the same approval storage hook.
 fixture.inspectOwner(a.id,(store,dbPath)=>{
  const stop=store.getModel(trip.id).days[0].items.find(x=>x.activityId==='dinner');
  const db=new DatabaseSync(dbPath);
  try{db.prepare('INSERT INTO owned_confirmed_places VALUES(?,?,?,?,?,?,?,?,?)').run(a.id,trip.id,'d1',stop.id,date,'Europe/Madrid','Venue',entry.placeId,now)}finally{db.close()}
 });
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');
 const url='http'+ '://127.0.0.1:'+fixture.server.address().port,root='/trips/trip1/booking-requests';
 async function req(account,suffix='',data,status=200){
  const res=await fetch(url+root+suffix,{method:data===undefined?'GET':'POST',headers:{...(account?{Authorization:'Bearer '+account.token}:{}),'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const out=await res.json();assert.equal(res.status,status,JSON.stringify(out));assert.equal(res.headers.get('cache-control'),'no-store');return out;
 }
 return {a,b,req,sends:()=>sends};
}
test('owner session reads, creates, approves once and reads archived messages',async t=>{
 const f=await setup(t);
 await f.req(null,'',undefined,401);await f.req(f.b,'',undefined,404);
 const list=await f.req(f.a);assertSchema('BookingRequestList',list);assert.equal(list.requestable.length,1);
 const item=await f.req(f.a,'',draft,201);assertSchema('BookingRequestView',item);assert.equal(item.status,'draft');
 await f.req(f.b,'/'+item.id+'/approve',{expectedRevision:1,confirm:true},404);
 const approved=await f.req(f.a,'/'+item.id+'/approve',{expectedRevision:1,confirm:true});
 assertSchema('BookingRequestView',approved);assert.equal(approved.status,'awaiting_reply');
 await f.req(f.a,'/'+item.id+'/approve',{expectedRevision:1,confirm:true},409);
 const messages=await f.req(f.a,'/'+item.id+'/messages');assertSchema('BookingRequestMessages',messages);assert.equal(messages.items[0].text,'Synthetic email');
 assert.equal(f.sends(),1);await f.req(f.b,'/'+item.id+'/messages',undefined,404);
});
test('disabled provider cannot approve; local draft cancellation is durable',async t=>{
 const f=await setup(t,false);
 const item=await f.req(f.a,'',draft,201);
 await f.req(f.a,'/'+item.id+'/approve',{expectedRevision:1,confirm:true},503);
 const cancelled=await f.req(f.a,'/'+item.id+'/cancel',{expectedRevision:1});
 assertSchema('BookingRequestView',cancelled);assert.equal(cancelled.status,'cancelled');assert.equal(f.sends(),0);
});
