import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openSessions} from '../server/account-sessions.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {ingestBookingMail} from '../server/booking-inbox.mjs';
import {extractStructuredBookingMail} from '../server/booking-mail-extraction.mjs';
import {bookingFactIdentity} from '../server/booking-fact-identity.mjs';

const domain='mail.rihla.invalid',now=Date.parse('2027-01-01T08:00:00Z'),key=Buffer.alloc(32,9);
const issuerKey='synthetic-airline';
const flight={'@context':'https://schema.org','@type':'FlightReservation',reservationNumber:'SYNTHETIC-RETURN',reservationStatus:'ReservationConfirmed',reservationFor:{'@type':'Flight',departureAirport:{iataCode:'MAD',name:'Synthetic departure',address:{addressLocality:'Madrid',addressCountry:'ES'}},arrivalAirport:{iataCode:'RUH',name:'Synthetic arrival',address:{addressLocality:'Riyadh',addressCountry:'SA'}},departureTime:'2027-01-15T20:00:00+01:00',arrivalTime:'2027-01-16T05:00:00+03:00'}};
const html=x=>'<script type="application/ld+json">'+JSON.stringify(x)+'</script>';
const identify=(ownerId,markup,includeFlightSegments)=>{
 const [candidate]=extractStructuredBookingMail(markup,{includeFlightSegments});
 return bookingFactIdentity(key,{ownerId,tripId:null,issuerKey,reference:candidate.reference,extracted:candidate.extracted,reservationState:candidate.reservationState});
};

test('rehearse segment migration against persisted legacy inbox facts without changing a review card',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-flight-replay-')),path=join(dir,'live.sqlite'),handles=[];
 t.after(()=>{for(const h of handles.toReversed()){h.close()}rmSync(dir,{recursive:true,force:true})});
 const sessions=openSessions(path,{clock:()=>now});handles.push(sessions);
 sessions.provision('owner_A');sessions.provision('owner_B');
 const a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),b=openOwnedStore(path,{ownerId:'owner_B',clock:()=>now});handles.push(a,b);
 const aa=a.issueBookingMailAlias(null,domain),bb=b.issueBookingMailAlias(null,domain);
 const db=new DatabaseSync(path);handles.push(db);
 const ingest=input=>ingestBookingMail(db,input,{domain,key,clock:()=>now});
 const message={recipient:aa.address,channel:'forward',deliveryId:'original',issuerKey,html:html(flight)};
 assert.deepEqual(ingest(message),{added:1,duplicate:false});
 const read=db.prepare('SELECT id,dedup_key,body FROM owned_booking_inbox WHERE owner_id=?');
 const original=read.get('owner_A');
 const old=identify('owner_A',message.html,false),enriched=identify('owner_A',message.html,true);
 assert.equal(original.dedup_key,old.exact);
 assert.equal(original.dedup_key,enriched.legacy);
 assert.notEqual(original.dedup_key,enriched.exact);
 assert.equal(JSON.parse(original.body).extracted.flightSegments,undefined);

 // Same facts over a different trusted channel leave the persisted review card intact.
 assert.deepEqual(ingest({...message,channel:'gmail',deliveryId:'redelivery'}),{added:0,duplicate:true});
 assert.deepEqual(read.get('owner_A'),original);
 assert.equal(a.listBookingInboxItems().length,1);

 // Compatibility is not exact identity: a changed departure shares the historical key.
 const revised=html({...flight,reservationFor:{...flight.reservationFor,departureTime:'2027-01-15T21:00:00+01:00'}});
 const changed=identify('owner_A',revised,true);
 assert.equal(changed.legacy,enriched.legacy);
 assert.notEqual(changed.exact,enriched.exact);
 assert.deepEqual(read.get('owner_A'),original);

 // Both identities are owner-scoped, including on real ingestion.
 assert.deepEqual(ingest({...message,recipient:bb.address}),{added:1,duplicate:false});
 const second=read.get('owner_B');
 assert.equal(second.dedup_key,identify('owner_B',message.html,true).legacy);
 assert.notEqual(second.dedup_key,original.dedup_key);
 assert.notEqual(second.id,original.id);
 assert.equal(b.listBookingInboxItems().length,1);
});
