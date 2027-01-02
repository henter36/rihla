import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openSessions} from '../server/account-sessions.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {ingestBookingMail} from '../server/booking-inbox.mjs';
import {bookingTripWindow} from '../server/booking-trip-window.mjs';
import {readWholeReferenceTripRecord} from '../server/reference-whole-journey-snapshot.mjs';
import {readTravelerAnswerTripRecord} from '../server/reference-traveler-trip-record.mjs';
import {assertSchema} from './contract-response-check.mjs';

const now=Date.parse('2027-01-01T08:00:00Z'),domain='mail.rihla.invalid';
const hotel={'@context':'https://schema.org','@type':'LodgingReservation',reservationNumber:'SYNTHETIC-REF',reservationStatus:'ReservationConfirmed',reservationFor:{'@type':'Hotel',name:'Hotel Sol',address:{addressLocality:'Madrid',addressCountry:'ES'}},checkinTime:'2027-01-15',checkoutTime:'2027-01-17'};
function travelerTrip(startDate,endDate,destination='Madrid'){
 const trip={id:randomUUID(),revision:2,requestId:randomUUID(),receiptId:randomUUID(),requestFingerprint:'a'.repeat(64),archiveSha256:'b'.repeat(64),destination,startDate,endDate,readiness:'draft',bookingExecuted:false,edits:[]};
 return readTravelerAnswerTripRecord({kind:'private_reference_trip',schemaVersion:6,trip});
}
function convertedTrip(startDate,endDate){
 const source=travelerTrip(null,null);
 const trip={...source.trip,revision:3,requestId:randomUUID(),receiptId:randomUUID(),startDate,endDate};
 return readTravelerAnswerTripRecord({kind:'private_reference_trip',schemaVersion:7,trip,conversion:{source,snapshotFingerprint:'c'.repeat(64),comparisonFingerprint:'d'.repeat(64),previewFingerprint:'e'.repeat(64)}});
}
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-native-booking-')),path=join(dir,'db.sqlite');
 const sessions=openSessions(path,{clock:()=>now});sessions.provision('A');sessions.provision('B');
 const a=openOwnedStore(path,{ownerId:'A',clock:()=>now}),b=openOwnedStore(path,{ownerId:'B',clock:()=>now}),db=new DatabaseSync(path);
 t.after(()=>{db.close();b.close();a.close();sessions.close();rmSync(dir,{recursive:true,force:true})});
 const alias=a.issueBookingMailAlias(null,domain);
 const put=(owner,record)=>db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)').run(record.trip.id,owner,record.trip.revision,JSON.stringify(record));
 const receive=(prepareAssociations=false,markup=hotel,options={})=>{
  const html='<script type="application/ld+json">'+JSON.stringify(markup)+'</script>';
  assert.equal(ingestBookingMail(db,{recipient:alias.address,deliveryId:'native-mail',channel:'forward',issuerKey:'synthetic',html},{domain,key:Buffer.alloc(32,8),clock:()=>now,prepareAssociations,...options}).added,1);
  return a.listBookingInboxItems()[0];
 };
 return {a,b,db,put,receive,path};
}

test('stored traveler-answer drafts with distinct or unknown dates do not hide an unrelated booking',t=>{
 const f=setup(t);
 const unrelated=convertedTrip('2027-02-01','2027-02-05');
 f.put('A',unrelated);
 f.put('A',travelerTrip(null,null));
 f.put('A',travelerTrip('2027-01-10',null));
 f.put('B',travelerTrip('2027-01-15','2027-01-18'));
 const item=f.receive();
 assert.ok(item.tripSuggestion,'only the same owner’s complete overlapping window can suppress the suggestion');
 assert.equal(item.tripSuggestion.startDate,'2027-01-15');
 const overlap=convertedTrip('2027-01-15','2027-01-18');
 f.put('A',overlap);
 assert.equal(f.a.listBookingInboxItems()[0].tripSuggestion,null);
 f.db.prepare('DELETE FROM owned_trips WHERE owner_id=? AND id=?').run('A',overlap.trip.id);
 assert.ok(f.a.listBookingInboxItems()[0].tripSuggestion);
});

test('the owner can explicitly link an imported hotel to a saved native trip, without rewriting its archive reference',t=>{
 const f=setup(t),record=travelerTrip('2027-01-15','2027-01-18'),wrong=travelerTrip('2027-02-15','2027-02-18'),unknown=travelerTrip('2027-01-15',null),other=travelerTrip('2027-01-15','2027-01-18');
 for(const candidate of [record,wrong,unknown])f.put('A',candidate);
 f.put('B',other);
 const item=f.receive(true),id=item.id,tripId=record.trip.id;
 assert.equal(item.association.state,'auto_linked_needs_review');
 assert.deepEqual(item.association.candidates.map(x=>x.tripId),[tripId]);
 const token=f.a.readBookingReview(id).reviewToken,input={id,tripId,baseRevision:2,reviewToken:token,confirm:true};
 assert.throws(()=>f.b.confirmBookingReview(input),{status:404});
 assert.throws(()=>f.a.confirmBookingReview({...input,tripId:other.trip.id}),{status:404});
 assert.throws(()=>f.a.confirmBookingReview({...input,tripId:wrong.trip.id}),{status:409});
 assert.throws(()=>f.a.confirmBookingReview({...input,tripId:unknown.trip.id}),{status:409});
 assert.throws(()=>f.a.confirmBookingReview({...input,baseRevision:1}),{status:409});
 assert.throws(()=>f.a.confirmBookingReview({...input,confirm:false}),{status:400});
 const before=f.db.prepare('SELECT body FROM owned_trips WHERE owner_id=? AND id=?').get('A',tripId).body;
 const approved=f.a.confirmBookingReview(input);
 assert.equal(approved.status,'linked');
 assert.equal(approved.review.tripId,tripId);
 assert.equal(approved.reportedState,'reported_confirmed');
 assert.equal(f.db.prepare('SELECT body FROM owned_trips WHERE owner_id=? AND id=?').get('A',tripId).body,before);
 assert.deepEqual(f.a.readStoredTripRecord(tripId),record);
 assertSchema('BookingInbox',{address:null,status:'not_configured',verifiedSenders:0,items:f.a.listBookingInboxItems()});
 assert.throws(()=>f.a.confirmBookingReview(input),{status:409});
 const reopened=openOwnedStore(f.path,{ownerId:'A',clock:()=>now});
 try{
  assert.equal(reopened.listBookingInboxItems()[0].review.tripId,tripId);
  assert.deepEqual(reopened.readStoredTripRecord(tripId),record);
 }finally{reopened.close()}
 assert.deepEqual(f.b.listBookingInboxItems(),[]);
});

test('date projection distinguishes native versions, partial timing and invalid dated records',()=>{
 const dates={startDate:'2027-01-15',endDate:'2027-01-18'},dayRows=[{date:dates.startDate},{date:dates.endDate}];
 const ref=(schemaVersion,trip)=>({kind:'private_reference_trip',schemaVersion,trip});
 const unified=(kind,timing)=>({kind:'private_unified_trip',schemaVersion:1,trip:{kind,timing}});
 for(const record of [
  {trip:{days:dayRows}},ref(2,{referencePlan:{days:dayRows}}),ref(4,{journey:dates}),
  ref(5,dates),travelerTrip(dates.startDate,dates.endDate),convertedTrip(dates.startDate,dates.endDate),unified('dated',dates)
 ])assert.deepEqual(bookingTripWindow(record),dates);
 for(const record of [ref(5,{startDate:null,endDate:dates.endDate}),travelerTrip(dates.startDate,null),unified('flexible',dates)]){
  assert.equal(bookingTripWindow(record),null);
 }
 assert.notEqual(bookingTripWindow(ref(4,{journey:{startDate:null,endDate:null}})),null);
 assert.notEqual(bookingTripWindow(ref(99,{})),null);
});

test('a return flight may link to a converted native trip on its evidenced local departure date',t=>{
 const f=setup(t),record=convertedTrip('2027-01-15','2027-01-18');
 f.put('A',record);
 const flight={'@context':'https://schema.org','@type':'FlightReservation',reservationNumber:'SYNTHETIC-RETURN',reservationStatus:'ReservationConfirmed',reservationFor:{'@type':'Flight',departureAirport:{iataCode:'MAD',address:{addressLocality:'Madrid',addressCountry:'ES'}},arrivalAirport:{iataCode:'RUH',address:{addressLocality:'Riyadh',addressCountry:'SA'}},departureTime:'2027-01-18T23:00:00+01:00',arrivalTime:'2027-01-19T07:00:00+03:00'}};
 const item=f.receive(true,flight,{includeFlightSegments:true,canRetainPlaceEvidence:()=>true});
 assert.equal(item.extracted.startDate,'2027-01-19');
 assert.equal(item.extracted.endDate,null);
 assert.deepEqual(item.association.candidates,[{tripId:record.trip.id,baseRevision:3,reason:'flight_departure'}]);
 const review=f.a.readBookingReview(item.id);
 const approved=f.a.confirmBookingReview({id:item.id,tripId:record.trip.id,baseRevision:3,reviewToken:review.reviewToken,confirm:true});
 assert.equal(approved.status,'linked');
 assert.deepEqual(approved.extracted,item.extracted);
 assert.deepEqual(f.a.readStoredTripRecord(record.trip.id),record);
});

test('a multi-city native journey matches the actual stop, not a fabricated single destination',t=>{
 const f=setup(t),example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
 const record=readWholeReferenceTripRecord({schemaVersion:4,kind:'private_reference_trip',trip:{id:randomUUID(),revision:2,journey:example.draft.journey}});
 f.put('A',record);
 const lodging={...hotel,reservationFor:{...hotel.reservationFor,address:{addressLocality:'Sevilla',addressCountry:'إسبانيا'}},checkinTime:'2026-12-24',checkoutTime:'2026-12-25'};
 const item=f.receive(true,lodging);
 assert.deepEqual(item.association.candidates,[{tripId:record.trip.id,baseRevision:2,reason:'lodging_overlap'}]);
 const approved=f.a.confirmBookingReview({id:item.id,tripId:record.trip.id,baseRevision:2,reviewToken:f.a.readBookingReview(item.id).reviewToken,confirm:true});
 assert.equal(approved.status,'linked');
 assert.deepEqual(f.a.readStoredTripRecord(record.trip.id),record);
});
