import test from 'node:test';
import assert from 'node:assert/strict';
import {createBookingRecipientDirectory} from '../server/booking-recipient-directory.mjs';
import {createBookingRequestService} from '../server/booking-request-service.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSessions} from '../server/account-sessions.mjs';
import {assertSchema} from './contract-response-check.mjs';
import {start} from './booking-request-fixture.mjs';
import {entry,trip,draft as input,bindPlace} from './booking-request-service-fixture.mjs';
function setup(t){
 const root=mkdtempSync(join(tmpdir(),'rihla-requests-')),path=join(root,'db.sqlite'),handles=[];
 let now=start;const clock=()=>now;
 t.after(()=>{for(const h of handles.toReversed()){h.close()}rmSync(root,{recursive:true,force:true})});
 const sessions=openSessions(path,{clock});handles.push(sessions);sessions.provision('A');sessions.provision('B');
 const open=ownerId=>{const s=openOwnedStore(path,{ownerId,clock});handles.push(s);return s};
 const a=open('A'),b=open('B');a.create(trip('a'));b.create(trip('b'));
 return {a,b,open,root,path,handles,clock,advance:ms=>{now+=ms}};
}

function bind(f){bindPlace({store:f.a,dbPath:f.path,ownerId:'A',tripId:'a'})}
function service(f,store=f.a,entries=[entry]){
 return createBookingRequestService({store,directory:createBookingRecipientDirectory({entries,clock:f.clock}),newId:()=> 'r1'});
}
test('verified match permits draft and view contains no recipient secrets',t=>{
 const f=setup(t);bind(f);const s=service(f);
 const list=s.list('a');assertSchema('BookingRequestList',list);assert.equal(list.requestable.length,1);
 const item=s.create('a',input);assertSchema('BookingRequestView',item);
 assert.equal(item.status,'draft');assert.equal(item.activityId,'dinner-stop');assert.equal(item.serviceName,entry.serviceName);
 assert.equal(f.a.getBookingRequest('r1').terms.recipientId,entry.id);
 assert.ok(!JSON.stringify(s.list('a')).includes(entry.email));assert.equal(Object.hasOwn(item,'recipientId'),false);
 assert.equal(service(f,f.b).list('b').requestable.length,0);
 assert.throws(()=>service(f,f.b).list('a'),{status:404});
});
test('missing or ambiguous recipient never removes activity and cannot create a draft',t=>{
 const f=setup(t);const s=service(f);
 assert.equal(s.list('a').requestable.length,0);assert.equal(f.a.get('a').days[0].activities.length,1);
 assert.throws(()=>s.create('a',input),{code:'BOOKING_ACTIVITY_NOT_REQUESTABLE'});
 bind(f);const ambiguous=service(f,f.a,[entry,{...entry,serviceId:'other'}]);
 assert.equal(ambiguous.list('a').requestable.length,0);
 assert.throws(()=>ambiguous.create('a',input),{code:'BOOKING_ACTIVITY_NOT_REQUESTABLE'});
});
test('stale trip, different date/currency, client email and unimplemented replacement are rejected',t=>{
 const f=setup(t);bind(f);const s=service(f);
 assert.throws(()=>s.create('a',{...input,tripRevision:2}),{code:'BOOKING_REQUEST_TRIP_STALE'});
 assert.throws(()=>s.create('a',{...input,date:'2027-01-16'}),{code:'BOOKING_ACTIVITY_NOT_REQUESTABLE'});
 assert.throws(()=>s.create('a',{...input,maxPrice:{minor:0,currency:'USD'}}),{code:'BOOKING_ACTIVITY_NOT_REQUESTABLE'});
 assert.throws(()=>s.create('a',{...input,email:'attacker@example.invalid'}),{status:400});
 assert.throws(()=>s.create('a',{...input,basedOnRequestId:'r0'}),{status:404});
 assert.deepEqual(f.a.listBookingRequests(),[]);
});
test('directory rejects unapproved, future, invalid email and duplicate entries',()=>{
 for(const e of [{...entry,approved:false},{...entry,verifiedAt:'2028-01-01T00:00:00.000Z'},{...entry,email:'invalid'},{...entry,sourceUrl:'not-a-url'}]){
  assert.throws(()=>createBookingRecipientDirectory({entries:[e],clock:()=>start}),{code:'BOOKING_DIRECTORY_INVALID'});
 }
 assert.throws(()=>createBookingRecipientDirectory({entries:[entry,entry],clock:()=>start}),{code:'BOOKING_DIRECTORY_DUPLICATE'});
});

test('a changed recipient under the same ID cannot consume the draft approval',async t=>{
 const f=setup(t);bind(f);const s=service(f);s.create('a',input);
 const stored=f.a.getBookingRequest('r1');
 assert.match(stored.recipientFingerprint,/^[a-f0-9]{64}$/);
 let sends=0;
 const changed=createBookingRequestService({store:f.a,directory:createBookingRecipientDirectory({entries:[{...entry,email:'changed@example.invalid'}],clock:f.clock}),clock:f.clock,canSend:()=>true,dispatch:async()=>{sends++}});
 await assert.rejects(changed.approve('a','r1',{expectedRevision:1,confirm:true}),{code:'BOOKING_RECIPIENT_CHANGED'});
 assert.equal(f.a.getBookingRequest('r1').status,'draft');assert.equal(sends,0);
});
