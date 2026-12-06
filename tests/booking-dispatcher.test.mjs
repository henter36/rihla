import test from 'node:test';
import assert from 'node:assert/strict';
import {createBookingDispatcher} from '../server/booking-dispatcher.mjs';
import {createSesBookingSender} from '../server/booking-ses-sender.mjs';
import {openDispatchJournal} from '../server/booking-dispatch-journal.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSessions} from '../server/account-sessions.mjs';
const start=Date.parse('2027-01-01T08:00:00Z');
const trip=id=>({id,revision:1,routes:[],days:[{id:'d1',date:'2027-01-15',zone:'Europe/Madrid',start:540,end:1320,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]}]});
const terms={recipientId:'restaurant',serviceType:'restaurant',serviceId:'dinner',date:'2027-01-15',zone:'Europe/Madrid',minute:1140,windowStart:1080,windowEnd:1200,party:3,maxPrice:{minor:0,currency:'EUR'}};
function setup(t){
 const root=mkdtempSync(join(tmpdir(),'rihla-requests-')),path=join(root,'db.sqlite'),handles=[];
 let now=start;const clock=()=>now;
 t.after(()=>{for(const h of handles.toReversed()){h.close()}rmSync(root,{recursive:true,force:true})});
 const sessions=openSessions(path,{clock});handles.push(sessions);sessions.provision('A');sessions.provision('B');
 const open=ownerId=>{const s=openOwnedStore(path,{ownerId,clock});handles.push(s);return s};
 const a=open('A'),b=open('B');a.create(trip('a'));b.create(trip('b'));
 return {a,b,open,root,path,handles,clock,advance:ms=>{now+=ms}};
}
const create=(s,id='r1',overrides={})=>s.createBookingRequest({id,tripId:'a',tripRevision:1,terms,...overrides});
const approve=(s,id='r1')=>s.approveBookingRequest(id,{expectedRevision:1,confirm:true,expiresAt:start+60000});

function fixture(t,overrides={}){
 const f=setup(t),calls=[],archive=[];
 class Client{async send(command){calls.push(command.input);return {MessageId:'synthetic-accepted'}}}
 class Command{constructor(input){this.input=input}}
 const sender=createSesBookingSender({SESv2Client:Client,SendEmailCommand:Command,enabled:true,region:'eu-west-1',fromAddress:'requests@example.invalid',replyDomain:'reply.example.invalid',replyKey:Buffer.alloc(32,2)});
 const journal=openDispatchJournal(join(f.root,'dispatch.sqlite'),{key:Buffer.alloc(32,3),create:true,excludePath:f.path});
 f.handles.push(sender,journal);
 const deps={withStore:(ownerId,fn)=>fn(ownerId==='A'?f.a:f.b),resolveRecipient:(id,serviceId)=>({id,serviceId,email:'venue@example.invalid',serviceName:'Dinner'}),sender,journal,archiveOutgoing:e=>{archive.push(e.prepared.message);return true},canDispatch:()=>true,clock:f.clock,newAttemptId:()=>'attempt-1',...overrides};
 const dispatcher=createBookingDispatcher(deps);
 return {...f,calls,archive,journal,dispatcher,deps};
}
const args={ownerId:'A',requestId:'r1',expectedRevision:2};
test('approved durable request archives before the single send and records provider acceptance',async t=>{
 const f=fixture(t);create(f.a);approve(f.a);
 const result=await f.dispatcher.dispatch(args);
 assert.equal(result.status,'awaiting_reply');assert.equal(f.calls.length,1);assert.equal(f.archive.length,1);
 assert.deepEqual(f.archive[0],f.calls[0]);
 assert.equal(f.journal.attemptOutcome({ownerId:'A',terms,attemptId:'attempt-1'}),'sent');
 await assert.rejects(f.dispatcher.dispatch(args),{code:'BOOKING_DISPATCH_NOT_AUTHORIZED'});
 assert.equal(f.calls.length,1);
});
test('concurrent dispatch claims only once, wrong owner and unapproved requests cannot send',async t=>{
 const f=fixture(t);create(f.a);
 await assert.rejects(f.dispatcher.dispatch({...args,ownerId:'B'}),{code:'BOOKING_REQUEST_NOT_FOUND'});
 await assert.rejects(f.dispatcher.dispatch({...args,expectedRevision:1}),{code:'BOOKING_DISPATCH_NOT_AUTHORIZED'});
 approve(f.a);
 const results=await Promise.allSettled([f.dispatcher.dispatch(args),f.dispatcher.dispatch(args)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.calls.length,1);
});
test('archive failure stops transport and records definite non-send',async t=>{
 const f=fixture(t,{archiveOutgoing:()=>{throw Error('archive unavailable')}});
 create(f.a);approve(f.a);
 const result=await f.dispatcher.dispatch(args);
 assert.equal(result.status,'needs_action');assert.equal(result.reason,'delivery_failed');
 assert.equal(f.calls.length,0);assert.equal(f.journal.attemptOutcome({ownerId:'A',terms,attemptId:'attempt-1'}),'not_sent');
});
test('recover exact accepted attempt after interrupted local update without sending',t=>{
 const f=fixture(t);create(f.a);approve(f.a);
 f.a.beginBookingDispatch('r1',{expectedRevision:2,attemptId:'attempt-1'});
 const claim={ownerId:'A',terms,attemptId:'attempt-1',now:start};
 f.journal.claim(claim);f.journal.finish({...claim,outcome:'sent'});
 assert.equal(f.dispatcher.recover({...args,expectedRevision:3}).status,'awaiting_reply');assert.equal(f.calls.length,0);
});
test('recovery of unrelated or absent attempt remains unknown and never resends',t=>{
 const f=fixture(t);create(f.a);approve(f.a);
 f.a.beginBookingDispatch('r1',{expectedRevision:2,attemptId:'attempt-1'});
 const claim={ownerId:'A',terms,attemptId:'other-attempt',now:start};
 f.journal.claim(claim);f.journal.finish({...claim,outcome:'sent'});
 assert.equal(f.dispatcher.recover({...args,expectedRevision:3}).status,'delivery_unknown');assert.equal(f.calls.length,0);
});
