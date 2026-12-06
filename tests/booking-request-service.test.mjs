import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createBookingRecipientDirectory} from '../server/booking-recipient-directory.mjs';
import {createBookingRequestService} from '../server/booking-request-service.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSessions} from '../server/account-sessions.mjs';
import {assertSchema} from './contract-response-check.mjs';
const start=Date.parse('2027-01-01T08:00:00Z');
const trip=id=>({id,revision:1,routes:[],days:[{id:'d1',date:'2027-01-15',zone:'Europe/Madrid',start:540,end:1320,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[{id:'dinner-stop',title:'Dinner',place:'Venue',start:1140,duration:60,earliest:540,latest:1320,fixed:false}]}]});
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

const entry={id:'restaurant',serviceId:'dinner',serviceName:'Dinner reservation',serviceType:'restaurant',currency:'EUR',email:'venue@example.invalid',placeId:'verified_place',sourceUrl:'https://example.invalid/contact',verifiedAt:new Date(start).toISOString(),approved:true,activityTitles:['Dinner'],language:'es'};
const input={activityId:'dinner-stop',tripRevision:1,date:terms.date,minute:terms.minute,windowStart:terms.windowStart,windowEnd:terms.windowEnd,party:terms.party,maxPrice:terms.maxPrice,basedOnRequestId:null};
function bind(f){
 const db=new DatabaseSync(f.path);f.handles.push(db);
 db.prepare('INSERT INTO owned_confirmed_places(owner_id,trip_id,day_id,stop_id,date,zone,label,place_id,saved_at) VALUES(?,?,?,?,?,?,?,?,?)').run('A','a','d1',f.a.getModel('a').days[0].items.find(i=>i.activityId==='dinner-stop').id,terms.date,terms.zone,'Venue',entry.placeId,start);
}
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
 assert.throws(()=>s.create('a',{...input,basedOnRequestId:'r0'}),{code:'BOOKING_REQUEST_REPLACEMENT_NOT_READY'});
 assert.deepEqual(f.a.listBookingRequests(),[]);
});
test('directory rejects unapproved, future, invalid email and duplicate entries',()=>{
 for(const e of [{...entry,approved:false},{...entry,verifiedAt:'2028-01-01T00:00:00.000Z'},{...entry,email:'invalid'},{...entry,sourceUrl:'ftp://example.invalid'}]){
  assert.throws(()=>createBookingRecipientDirectory({entries:[e],clock:()=>start}),{code:'BOOKING_DIRECTORY_INVALID'});
 }
 assert.throws(()=>createBookingRecipientDirectory({entries:[entry,entry],clock:()=>start}),{code:'BOOKING_DIRECTORY_DUPLICATE'});
});
