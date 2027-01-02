import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {bookingTripSuggestion} from '../server/booking-trip-suggestion.mjs';
import {initializeBookingInbox,bookingInboxAccess} from '../server/booking-inbox.mjs';
import {assertSchema} from './contract-response-check.mjs';

const now=Date.parse('2027-01-01T08:00:00Z');
const extracted={kind:'lodging',title:'Hotel Sol',city:'Madrid',startDate:'2027-01-15',endDate:'2027-01-19',startTime:900,endTime:720,from:null,to:null,travelers:2,method:'structured_markup',unverifiedFields:[]};
const item={id:'preview-1',receivedAt:new Date(now).toISOString(),kind:'lodging',summary:'Hotel Sol',status:'pending_link',sourceRef:'mail:preview-1',suggestedMatch:null,extracted,tripSuggestion:null,reportedState:'reported_confirmed'};
const opts={now};
test('complete hotel evidence prefills dates and base without invented duration or timezone',()=>{
 const suggestion=bookingTripSuggestion(item,opts);
 assert.deepEqual(suggestion,{destination:'Madrid',startDate:'2027-01-15',endDate:'2027-01-19',basePlace:'Hotel Sol',zone:null,fixed:[]});
 assertSchema('TripStartSuggestion',suggestion);
 assert.equal(item.tripSuggestion,null);
});
test('one-way flight and model-unverified or cancelled records do not invent trips',()=>{
 for(const candidate of [
  {...item,extracted:{...extracted,kind:'flight',endDate:null}},
  {...item,extracted:{...extracted,startDate:'2027-02-30'}},
  {...item,extracted:{...extracted,unverifiedFields:['startDate']}},
  {...item,reportedState:'unknown'},
  {...item,reportedState:'reported_cancelled'},
  {...item,status:'linked'}
 ]){assert.equal(bookingTripSuggestion(candidate,opts),null)}
 assert.equal(bookingTripSuggestion(item,{...opts,tripId:'existing'}),null);
 assert.equal(bookingTripSuggestion(item,{now:Date.parse('2027-01-20')}),null);
});
test('existing trip overlap or proven cancellation suppresses suggestion; display facts alone do not',()=>{
 const windows=[{startDate:'2027-01-19',endDate:'2027-01-21'}];
 assert.equal(bookingTripSuggestion(item,{...opts,windows}),null);
 assert.ok(bookingTripSuggestion(item,{...opts,windows:[{startDate:'2027-01-20',endDate:'2027-01-21'}]}));
 const cancelled={item:{...item,reportedState:'reported_cancelled'},correlationKey:'a'.repeat(64)};
 assert.ok(bookingTripSuggestion(item,{...opts,items:[cancelled]}));
 assert.ok(bookingTripSuggestion(item,{...opts,items:[cancelled],correlationKey:'b'.repeat(64)}));
 assert.equal(bookingTripSuggestion(item,{...opts,items:[cancelled],correlationKey:'a'.repeat(64)}),null);
});
test('explicit flight return can prefill a city and dates without fabricating a hotel',()=>{
 const flight={...item,kind:'flight',extracted:{...extracted,kind:'flight',title:'RUH to MAD',from:'RUH',to:'MAD'}};
 assert.equal(bookingTripSuggestion(flight,opts).basePlace,null);
});
test('owner-scoped inbox projects suggestions at read time and never persists or creates trips',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE owned_trips(owner_id TEXT,id TEXT,body TEXT,PRIMARY KEY(owner_id,id))');
 initializeBookingInbox(db);
 const insert=db.prepare('INSERT INTO owned_booking_inbox VALUES(?,?,?,?,?,?)');
 insert.run('A',item.id,null,now,'a',JSON.stringify(item));
 insert.run('B',item.id,null,now,'b',JSON.stringify(item));
 const addTrip=db.prepare('INSERT INTO owned_trips VALUES(?,?,?)');
 const body=JSON.stringify({trip:{days:[{date:'2027-01-15'},{date:'2027-01-19'}]}});
 addTrip.run('B','trip-b',body);
 const a=bookingInboxAccess(db,'A',{clock:()=>now}),b=bookingInboxAccess(db,'B',{clock:()=>now});
 assert.ok(a.listBookingInboxItems()[0].tripSuggestion);
 assert.equal(b.listBookingInboxItems()[0].tripSuggestion,null);
 addTrip.run('A','trip-a',body);
 assert.equal(a.listBookingInboxItems()[0].tripSuggestion,null);
 assert.equal(JSON.parse(db.prepare('SELECT body FROM owned_booking_inbox WHERE owner_id=?').get('A').body).tripSuggestion,null);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,2);
});

test('native dated trip windows suppress only the correct owner’s overlapping start suggestion',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE owned_trips(owner_id TEXT,id TEXT,body TEXT,PRIMARY KEY(owner_id,id))');
 initializeBookingInbox(db);
 const insert=db.prepare('INSERT INTO owned_booking_inbox VALUES(?,?,?,?,?,?)');
 for(const owner of ['A','B'])insert.run(owner,item.id,null,now,owner,JSON.stringify(item));
 const put=db.prepare('INSERT INTO owned_trips VALUES(?,?,?)');
 const del=db.prepare('DELETE FROM owned_trips WHERE owner_id=?');
 const a=bookingInboxAccess(db,'A',{clock:()=>now}),b=bookingInboxAccess(db,'B',{clock:()=>now});
 const suggestion=access=>access.listBookingInboxItems()[0].tripSuggestion;
 const reference=(startDate,endDate)=>({schemaVersion:2,kind:'private_reference_trip',
  trip:{referencePlan:{days:[{date:startDate},{date:endDate}]}}});
 const unified=(kind,startDate,endDate)=>({schemaVersion:1,kind:'private_unified_trip',
  trip:{kind,timing:{startDate,endDate}}});
 for(const body of [reference('2027-01-15','2027-01-19'),unified('dated','2027-01-15','2027-01-19')]){
  put.run('A','dated',JSON.stringify(body));
  assert.equal(suggestion(a),null);
  assert.ok(suggestion(b));
  del.run('A');
 }
 for(const body of [reference('2027-01-20','2027-01-21'),unified('dated','2027-01-20','2027-01-21'),
  unified('flexible',null,'2027-01-19')]){
  put.run('A','other',JSON.stringify(body));
  assert.ok(suggestion(a));
  del.run('A');
 }
 // No writes or associations occur when an existing native trip is found.
 assert.equal(JSON.parse(db.prepare('SELECT body FROM owned_booking_inbox WHERE owner_id=?').get('A').body).tripSuggestion,null);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,0);
});
