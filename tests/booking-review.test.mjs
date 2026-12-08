import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSessions} from '../server/account-sessions.mjs';
import {ingestBookingMail} from '../server/booking-inbox.mjs';
import {extractStructuredBookingMail} from '../server/booking-mail-extraction.mjs';
import {assertSchema} from './contract-response-check.mjs';
import {openFixtureDeletionRunner} from '../server/privacy-delete-runner.mjs';
import {sanitizeFixtureBackup} from '../server/privacy-restore.mjs';
import {PRIVACY_GRACE_MS} from '../server/privacy-requests.mjs';
const now=Date.parse('2027-01-01T08:00:00Z'),domain='mail.rihla.invalid';
const hotel={'@context':'https://schema.org','@type':'LodgingReservation',reservationNumber:'SECRET',reservationStatus:'ReservationConfirmed',reservationFor:{'@type':'Hotel',name:'Hotel Sol',address:{addressLocality:'Madrid'}},checkinTime:'2027-01-15',checkoutTime:'2027-01-17'};
const trip=id=>({id,revision:1,destination:'Madrid',routes:[],days:['2027-01-15','2027-01-16','2027-01-17','2027-01-18'].map((date,i)=>({id:'d'+i,date,zone:'Europe/Madrid',start:540,end:1140,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]}))});
function setup(t){
 const root=mkdtempSync(join(tmpdir(),'rihla-review-')),path=join(root,'db.sqlite');
 const sessions=openSessions(path,{clock:()=>now});sessions.provision('A');sessions.provision('B');
 const a=openOwnedStore(path,{ownerId:'A',clock:()=>now}),b=openOwnedStore(path,{ownerId:'B',clock:()=>now}),db=new DatabaseSync(path);
 t.after(()=>{db.close();b.close();a.close();sessions.close();rmSync(root,{recursive:true,force:true})});
 a.create(trip('a'));a.create(trip('a2'));b.create(trip('b'));
 const alias=a.issueBookingMailAlias(null,domain);
 function receive(overrides={},tripId=null){
  const address=tripId?a.issueBookingMailAlias(tripId,domain).address:alias.address;
  const html='<script type="application/ld+json">'+JSON.stringify({...hotel,...overrides})+'</script>';
  ingestBookingMail(db,{recipient:address,deliveryId:'delivery-'+String(db.prepare('SELECT COUNT(*) AS n FROM owned_booking_mail_deliveries').get().n),channel:'forward',issuerKey:'synthetic',html},{domain,key:Buffer.alloc(32,8),clock:()=>now});
  return a.listBookingInboxItems().find(i=>i.status==='pending_link');
 }
 return {a,b,db,receive,path,root};
}
const confirm=(review,tripId='a')=>({id:review.item.id,reviewToken:review.reviewToken,tripId,baseRevision:1,confirm:true});
test('owner accepts a preview without mutating itinerary; approved nights cover the gap',t=>{
 const f=setup(t),item=f.receive(),before=f.a.get('a'),review=f.a.readBookingReview(item.id);
 assert.deepEqual(f.a.getTripGaps('a').items,[]);
 const approved=f.a.confirmBookingReview(confirm(review));
 assert.equal(approved.status,'linked');assert.deepEqual(approved.extracted,item.extracted);
 assert.equal(approved.review.state,'user_confirmed');assert.equal(approved.reportedState,'reported_confirmed');
 assert.deepEqual(f.a.get('a'),before);
 assertSchema('BookingInbox',{address:null,status:'not_configured',verifiedSenders:0,items:f.a.listBookingInboxItems()});
 assert.deepEqual(f.a.getTripGaps('a').items.map(x=>x.dayIds),[['d2']]);
 assert.throws(()=>f.a.confirmBookingReview(confirm(review)),{code:'BOOKING_REVIEW_STALE'});
 const receipt=f.a.generatePrivacyExport({kind:'export',confirm:true}),out=f.a.readPrivacyExport(receipt.id);
 assert.equal(out.bookingInboxItems[0].review.tripId,'a');
 assert.ok(!JSON.stringify(out.bookingInboxItems).includes('SECRET'));
});
test('stale review, wrong owner, wrong trip and missing explicit consent fail closed',t=>{
 const f=setup(t),item=f.receive(),review=f.a.readBookingReview(item.id),input=confirm(review);
 assert.throws(()=>f.b.readBookingReview(item.id),{status:404});
 assert.throws(()=>f.b.confirmBookingReview(input),{status:404});
 assert.throws(()=>f.a.confirmBookingReview({...input,tripId:'b'}),{status:404});
 assert.throws(()=>f.a.confirmBookingReview({...input,confirm:false}),{status:400});
 assert.throws(()=>f.a.confirmBookingReview({...input,reviewToken:'0'.repeat(64)}),{status:409});
 assert.throws(()=>f.a.confirmBookingReview({...input,baseRevision:2}),{status:409});
 assert.equal(f.a.listBookingInboxItems()[0].status,'pending_link');
});
test('trip-specific forwarding cannot link to another trip; cancellation cannot be confirmed as a booking',t=>{
 const f=setup(t),item=f.receive({},'a'),review=f.a.readBookingReview(item.id);
 assert.throws(()=>f.a.confirmBookingReview(confirm(review,'a2')),{status:409});
 f.a.confirmBookingReview(confirm(review));
 const cancelled=f.receive({reservationStatus:'ReservationCancelled'});
 assert.throws(()=>f.a.readBookingReview(cancelled.id),{status:409});
});
test('model extracted dates need explicit review, and out-of-trip reservations fail',t=>{
 const f=setup(t),item=f.receive(),review=f.a.readBookingReview(item.id);
 const changed={...review.item,reportedState:'unknown',extracted:{...review.item.extracted,method:'model_extraction',unverifiedFields:['kind','startDate','endDate']}};
 f.db.prepare('UPDATE owned_booking_inbox SET body=? WHERE id=?').run(JSON.stringify(changed),item.id);
 assert.throws(()=>f.a.confirmBookingReview(confirm(review)),{status:409});
 const current=f.a.readBookingReview(item.id);
 const approved=f.a.confirmBookingReview(confirm(current));
 assert.equal(approved.reportedState,'unknown');
 assert.ok(approved.extracted.unverifiedFields.includes('startDate'));
 assert.deepEqual(f.a.getTripGaps('a').items.map(x=>x.dayIds),[['d2']]);
 const outside=f.receive({checkinTime:'2027-02-15',checkoutTime:'2027-02-17'});
 assert.throws(()=>f.a.confirmBookingReview(confirm(f.a.readBookingReview(outside.id))),{status:409});
});

test('new original venue evidence invalidates an earlier booking review without altering the itinerary',t=>{
 const f=setup(t),item=f.receive(),before=f.a.get('a'),old=f.a.readBookingReview(item.id);
 const evidence=[{role:'lodging',name:'Hotel Sol',iataCode:null,address:{streetAddress:'10 Example Street',postalCode:'12345',city:'Madrid',region:null,country:'ES'},point:{latitude:40,longitude:-3},source:'reservation_markup',sourceRef:item.sourceRef,retention:'allowed',reviewRequired:true}];
 f.a.stageBookingPlaceEvidence(item.id,old.reviewToken,evidence);
 assert.throws(()=>f.b.readBookingPlaceEvidence(item.id),{status:404});
 assert.throws(()=>f.a.confirmBookingReview(confirm(old)),{code:'BOOKING_REVIEW_STALE'});
 const fresh=f.a.readBookingReview(item.id);
 assert.notEqual(fresh.reviewToken,old.reviewToken);
 assert.deepEqual(fresh.item.placeEvidence,evidence);
 const result=f.a.confirmBookingReview(confirm(fresh));
 assert.deepEqual(result.placeEvidence,evidence);
 assert.equal(result.review.state,'user_confirmed');
 assert.deepEqual(f.a.get('a'),before);
 assert.equal(f.a.listBookingInboxItems()[0].placeEvidence,undefined);
 assert.throws(()=>f.a.stageBookingPlaceEvidence(item.id,fresh.reviewToken,evidence),{code:'BOOKING_PLACE_EVIDENCE_STALE'});
});

test('owner export reads original venue evidence only while the source booking still exists',t=>{
 const f=setup(t),aliasA=f.a.issueBookingMailAlias(null,domain);
 const markup={...hotel,reservationFor:{...hotel.reservationFor,geo:{latitude:40,longitude:-3}}};
 const envelope={recipient:aliasA.address,deliveryId:'erase-before-rights',channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(markup)+'</script>'};
 const opts={domain,key:Buffer.alloc(32,8),clock:()=>now};
 ingestBookingMail(f.db,envelope,opts);
 const item=f.a.listBookingInboxItems()[0];
 assert.deepEqual(f.a.listBookingPlaceEvidence(),[]);
 ingestBookingMail(f.db,{...envelope,deliveryId:'erase-after-rights'},{...opts,canRetainPlaceEvidence:()=>true});
 const evidence=f.a.readBookingReview(item.id).item.placeEvidence;
 assert.equal(evidence.length,1);
 assert.deepEqual(evidence[0].point,{latitude:40,longitude:-3});
 const receipt=f.a.generatePrivacyExport({kind:'export',confirm:true});
 const own=f.a.readPrivacyExport(receipt.id);
 assert.deepEqual(own.bookingPlaceEvidence,[{bookingItemId:item.id,evidence}]);
 assert.equal(own.bookingPlaceRefs,undefined);
 const other=f.b.generatePrivacyExport({kind:'export',confirm:true});
 assert.equal(f.b.readPrivacyExport(other.id).bookingPlaceEvidence,undefined);
 f.db.exec('PRAGMA foreign_keys=ON');
 f.db.prepare('DELETE FROM owned_booking_inbox WHERE owner_id=? AND id=?').run('A',item.id);
 assert.deepEqual(f.a.readPrivacyExport(receipt.id).bookingPlaceEvidence,[]);
 assert.deepEqual(f.a.listBookingPlaceEvidence(),[]);
});

test('account erasure and restored backups remove original venue evidence without touching the other owner',t=>{
 const f=setup(t),item=f.receive(),review=f.a.readBookingReview(item.id);
 const evidence=[{role:'lodging',name:'Hotel Sol',iataCode:null,address:{streetAddress:'10 Example Street',postalCode:null,city:'Madrid',region:null,country:'ES'},point:{latitude:40,longitude:-3},source:'reservation_markup',sourceRef:item.sourceRef,retention:'allowed',reviewRequired:true}];
 f.a.stageBookingPlaceEvidence(item.id,review.reviewToken,evidence);
 const alias=f.b.issueBookingMailAlias(null,domain);
 ingestBookingMail(f.db,{recipient:alias.address,deliveryId:'other-owner',channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(hotel)+'</script>'},{domain,key:Buffer.alloc(32,8),clock:()=>now});
 const other=f.b.listBookingInboxItems()[0],otherReview=f.b.readBookingReview(other.id);
 f.b.stageBookingPlaceEvidence(other.id,otherReview.reviewToken,[{...evidence[0],sourceRef:other.sourceRef}]);
 const staged=join(f.root,'staged.sqlite'),journalPath=join(f.root,'journal.sqlite'),key=Buffer.alloc(32,7);
 f.db.prepare('VACUUM INTO ?').run(staged);
 const runner=openFixtureDeletionRunner(f.path,{clock:()=>now+PRIVACY_GRACE_MS,key,journalPath,createJournal:true});
 try{
  f.a.receivePrivacyRequest({kind:'delete',confirm:true});
  assert.deepEqual(runner.run(),{completed:1,failed:0});
  assert.deepEqual(f.a.listBookingPlaceEvidence(),[]);
  assert.equal(f.b.listBookingPlaceEvidence().length,1);
  sanitizeFixtureBackup(staged,{backupCreatedAt:now,now:now+PRIVACY_GRACE_MS,journalPath,key});
  const restored=new DatabaseSync(staged);
  try{
   assert.deepEqual(restored.prepare('SELECT owner_id FROM owned_booking_place_evidence').all().map(row=>row.owner_id),['B']);
  }finally{restored.close()}
 }finally{runner.close()}
});

test('trusted ingress retains authorized original evidence atomically, ignores envelope rights and deduplicates',t=>{
 const f=setup(t),alias=f.a.issueBookingMailAlias(null,domain);
 const markup={...hotel,reservationFor:{...hotel.reservationFor,address:{addressLocality:'Madrid',streetAddress:'10 Example Street',postalCode:'12345',addressCountry:'ES'},geo:{latitude:40,longitude:-3}}};
 const envelope={recipient:alias.address,deliveryId:'authorized-original',channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(markup)+'</script>',retention:'allowed'};
 const opts={domain,key:Buffer.alloc(32,8),clock:()=>now};
 const rights=[];
 const authorized={...opts,canRetainPlaceEvidence:context=>{rights.push(context);return context.ownerId==='A'&&context.issuerKey==='synthetic'}};
 assert.deepEqual(ingestBookingMail(f.db,envelope,authorized),{added:1,duplicate:false});
 const item=f.a.listBookingInboxItems()[0],review=f.a.readBookingReview(item.id);
 assert.deepEqual(review.item.placeEvidence,[{role:'lodging',name:'Hotel Sol',iataCode:null,address:{streetAddress:'10 Example Street',postalCode:'12345',city:'Madrid',region:null,country:'ES'},point:{latitude:40,longitude:-3},source:'reservation_markup',reviewRequired:true,sourceRef:item.sourceRef,retention:'allowed'}]);
 assert.deepEqual(rights,[{ownerId:'A',issuerKey:'synthetic',role:'lodging',source:'reservation_markup'}]);
 assert.deepEqual(ingestBookingMail(f.db,{...envelope,deliveryId:'same-facts'},authorized),{added:0,duplicate:true});
 assert.equal(rights.length,1);
 const untrusted={...markup,reservationNumber:'another'};
 ingestBookingMail(f.db,{...envelope,deliveryId:'untrusted-rights',html:'<script type="application/ld+json">'+JSON.stringify(untrusted)+'</script>'},opts);
 assert.equal(f.a.listBookingPlaceEvidence().length,1);
 assert.deepEqual(f.b.listBookingPlaceEvidence(),[]);
});

test('trusted opt-in links a structured booking tentatively without changing itinerary or protecting a reservation',t=>{
 const f=setup(t),before=f.a.get('a'),alias=f.a.issueBookingMailAlias('a',domain);
 const envelope={recipient:alias.address,deliveryId:'tentative',channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(hotel)+'</script>'};
 ingestBookingMail(f.db,envelope,{domain,key:Buffer.alloc(32,8),clock:()=>now,prepareAssociations:true});
 const item=f.a.listBookingInboxItems()[0],review=f.a.readBookingReview(item.id);
 assert.equal(item.status,'pending_link');
 assert.equal(item.review,undefined);
 assert.equal(item.association.state,'auto_linked_needs_review');
 assert.deepEqual(item.association.candidates,[{tripId:'a',baseRevision:1,reason:'lodging_overlap'}]);
 assertSchema('BookingAssociation',item.association);
 assert.deepEqual(f.a.get('a'),before);
 assert.deepEqual(f.a.getTripGaps('a').items,[]);
 assert.equal(f.a.confirmBookingReview(confirm(review)).association,undefined);
 assert.deepEqual(f.a.get('a'),before);
});
test('ambiguous owner trips remain candidates; unlink is explicit, durable and invalidates old review',t=>{
 const f=setup(t),alias=f.a.issueBookingMailAlias(null,domain);
 const envelope={recipient:alias.address,deliveryId:'ambiguous',channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(hotel)+'</script>'};
 const opts={domain,key:Buffer.alloc(32,8),clock:()=>now,prepareAssociations:true};
 ingestBookingMail(f.db,envelope,opts);
 const item=f.a.listBookingInboxItems()[0],old=f.a.readBookingReview(item.id),link=f.a.readBookingAssociation(item.id);
 assert.equal(item.association.state,'ambiguous_needs_review');
 assert.deepEqual(item.association.candidates.map(c=>c.tripId),['a','a2']);
 const input={id:item.id,associationRevision:1,reviewToken:link.reviewToken,confirm:true};
 assert.throws(()=>f.b.unlinkBookingAssociation(input),{status:404});
 assert.throws(()=>f.a.unlinkBookingAssociation({...input,confirm:false}),{status:400});
 const receipt=f.a.unlinkBookingAssociation(input);
 assertSchema('BookingAssociationUnlinkReceipt',receipt);
 assert.equal(receipt.association.state,'unlinked_by_traveler');
 assert.throws(()=>f.a.confirmBookingReview(confirm(old)),{code:'BOOKING_REVIEW_STALE'});
 assert.throws(()=>f.a.unlinkBookingAssociation(input),{status:409});
 assert.deepEqual(ingestBookingMail(f.db,{...envelope,deliveryId:'replay-facts'},opts),{added:0,duplicate:true});
 assert.equal(f.a.listBookingInboxItems()[0].association.state,'unlinked_by_traveler');
 assert.equal(f.a.listBookingInboxItems()[0].tripSuggestion,null);
});

test('an opted-in unmatched booking is reconsidered after trip creation or revision, but never after explicit unlink',t=>{
 const f=setup(t),alias=f.a.issueBookingMailAlias(null,domain);
 const later={...hotel,checkinTime:'2027-02-15',checkoutTime:'2027-02-17'};
 ingestBookingMail(f.db,{recipient:alias.address,deliveryId:'later-booking',channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(later)+'</script>'},{domain,key:Buffer.alloc(32,8),clock:()=>now,prepareAssociations:true});
 const initial=f.a.listBookingInboxItems()[0];
 assert.equal(initial.association.state,'unmatched');
 const old=f.a.readBookingReview(initial.id);
 const next={...trip('later'),days:trip('later').days.map((d,i)=>({...d,date:'2027-02-'+String(15+i)}))};
 f.b.create({...next,id:'other-later'});
 assert.equal(f.a.listBookingInboxItems()[0].association.state,'unmatched');
 f.a.create(next);
 const linked=f.a.listBookingInboxItems()[0];
 assert.equal(linked.association.state,'auto_linked_needs_review');
 assert.deepEqual(linked.association.candidates,[{tripId:'later',baseRevision:1,reason:'lodging_overlap'}]);
 assert.equal(linked.association.associationRevision,2);
 assert.throws(()=>f.a.confirmBookingReview(confirm(old,'later')),{code:'BOOKING_REVIEW_STALE'});
 assert.equal(f.a.save({...next,revision:2},1),true);
 const fresh=f.a.readBookingAssociation(initial.id);
 assert.equal(fresh.item.association.candidates[0].baseRevision,2);
 assert.equal(fresh.item.association.associationRevision,3);
 f.a.unlinkBookingAssociation({id:initial.id,reviewToken:fresh.reviewToken,associationRevision:3,confirm:true});
 f.a.create({...next,id:'second-later'});
 assert.equal(f.a.listBookingInboxItems()[0].association.state,'unlinked_by_traveler');
 assert.equal(f.a.listBookingInboxItems()[0].association.associationRevision,4);
});

test('return booking association reads only retained airport evidence on owner trip refresh',t=>{
 const f=setup(t),alias=f.a.issueBookingMailAlias(null,domain);
 const flight={'@context':'https://schema.org','@type':'FlightReservation',reservationNumber:'RETURN',reservationStatus:'ReservationConfirmed',reservationFor:{'@type':'Flight',departureAirport:{iataCode:'MAD',name:'Madrid Airport',address:{addressLocality:'Madrid',addressCountry:'ES'}},arrivalAirport:{iataCode:'RUH',name:'Riyadh Airport',address:{addressLocality:'Riyadh',addressCountry:'SA'}},departureTime:'2027-01-18T23:00:00+01:00',arrivalTime:'2027-01-19T07:00:00+03:00'}};
 const html='<script type="application/ld+json">'+JSON.stringify(flight)+'</script>';
 const opts={domain,key:Buffer.alloc(32,8),clock:()=>now,prepareAssociations:true};
 ingestBookingMail(f.db,{recipient:alias.address,deliveryId:'return-with-rights',channel:'forward',issuerKey:'synthetic',html},{...opts,canRetainPlaceEvidence:context=>context.role==='departure_airport'});
 const item=f.a.listBookingInboxItems()[0];
 assert.equal(item.association.state,'unmatched','legacy ingress does not activate the flight segment migration');
 assert.equal(f.a.readBookingReview(item.id).item.placeEvidence[0].iataCode,'MAD');
 // Seed the already-defined structured segment shape; live extraction of
 // segments remains disabled until the identity migration is approved.
 const [candidate]=extractStructuredBookingMail(html,{includeFlightSegments:true});
 const store=f.db.prepare('UPDATE owned_booking_inbox SET body=? WHERE owner_id=? AND id=?');
 const read=f.db.prepare('SELECT body FROM owned_booking_inbox WHERE owner_id=? AND id=?');
 const staged=JSON.parse(read.get('A',item.id).body);
 store.run(JSON.stringify({...staged,extracted:candidate.extracted}),'A',item.id);
 const before=f.a.get('a');
 assert.equal(f.a.save({...before,revision:2},1),true);
 const updated=f.a.listBookingInboxItems()[0];
 assert.equal(updated.association.state,'ambiguous_needs_review');
 assert.deepEqual(updated.association.candidates,[{tripId:'a',baseRevision:2,reason:'flight_departure'},{tripId:'a2',baseRevision:1,reason:'flight_departure'}]);
 assert.equal(updated.review,undefined);
 assert.equal(updated.status,'pending_link');
 assert.deepEqual(f.b.listBookingInboxItems(),[]);
 assert.deepEqual(f.a.get('a'),{...before,revision:2});
 const deniedHtml=html.replace('RETURN','RETURN-DENIED');
 ingestBookingMail(f.db,{recipient:alias.address,deliveryId:'return-no-rights',channel:'forward',issuerKey:'synthetic',html:deniedHtml},{...opts,canRetainPlaceEvidence:()=>false});
 const denied=f.a.listBookingInboxItems().find(x=>x.id!==item.id);
 const deniedStored=JSON.parse(read.get('A',denied.id).body);
 store.run(JSON.stringify({...deniedStored,extracted:candidate.extracted}),'A',denied.id);
 assert.equal(f.a.save({...before,revision:3},2),true);
 assert.equal(f.a.listBookingInboxItems().find(x=>x.id===denied.id).association.state,'unmatched');
 assert.equal(f.a.listBookingInboxItems().find(x=>x.id===item.id).association.candidates[0].baseRevision,3);
 const deniedReview=f.a.readBookingReview(denied.id);
 assert.throws(()=>f.a.confirmBookingReview({...confirm(deniedReview,'a'),baseRevision:3}),{code:'BOOKING_REVIEW_TRIP_CONFLICT'});
 const restored=ingestBookingMail(f.db,{recipient:alias.address,deliveryId:'return-now-authorized',channel:'forward',issuerKey:'synthetic',html:deniedHtml},{...opts,canRetainPlaceEvidence:context=>context.role==='departure_airport'});
 assert.deepEqual(restored,{added:0,duplicate:true});
 assert.equal(f.a.listBookingInboxItems().length,2);
 const refreshed=f.a.listBookingInboxItems().find(x=>x.id===denied.id);
 assert.equal(refreshed.association.state,'ambiguous_needs_review');
 assert.equal(refreshed.association.associationRevision,denied.association.associationRevision+1);
 assert.deepEqual(refreshed.association.candidates,[{tripId:'a',baseRevision:3,reason:'flight_departure'},{tripId:'a2',baseRevision:1,reason:'flight_departure'}]);
 assert.throws(()=>f.a.confirmBookingReview({...confirm(deniedReview,'a'),baseRevision:3}),{code:'BOOKING_REVIEW_STALE'});
 const validReview=f.a.readBookingReview(item.id);
 assert.throws(()=>f.a.confirmBookingReview({...confirm(validReview,'a'),baseRevision:2}),{code:'BOOKING_REVIEW_TRIP_CONFLICT'});
 assert.throws(()=>f.b.confirmBookingReview({...confirm(validReview,'a'),baseRevision:3}),{code:'BOOKING_REVIEW_NOT_FOUND'});
 const approved=f.a.confirmBookingReview({...confirm(validReview,'a'),baseRevision:3});
 assert.equal(approved.review.state,'user_confirmed');
 assert.equal(approved.review.tripId,'a');
 assert.equal(approved.extracted.startDate,'2027-01-19');
 assert.equal(approved.extracted.flightSegments[0].departureLocalDate,'2027-01-18');
 assert.deepEqual(f.a.get('a'),{...before,revision:3});
});

test('a new delivery may enrich an unchanged pending duplicate once without replacing its identity',t=>{
 const f=setup(t),alias=f.a.issueBookingMailAlias(null,domain);
 const markup={...hotel,reservationFor:{...hotel.reservationFor,address:{addressLocality:'Madrid',addressCountry:'ES'},geo:{latitude:40,longitude:-3}}};
 const html='<script type="application/ld+json">'+JSON.stringify(markup)+'</script>';
 const envelope={recipient:alias.address,deliveryId:'before-rights',channel:'forward',issuerKey:'synthetic',html};
 const opts={domain,key:Buffer.alloc(32,8),clock:()=>now,prepareAssociations:true};
 ingestBookingMail(f.db,envelope,opts);
 const item=f.a.listBookingInboxItems()[0],old=f.a.readBookingReview(item.id);
 assert.equal(old.item.placeEvidence,undefined);
 const allowed={...opts,canRetainPlaceEvidence:()=>true};
 assert.deepEqual(ingestBookingMail(f.db,{...envelope,deliveryId:'after-rights'},allowed),{added:0,duplicate:true});
 const enriched=f.a.readBookingReview(item.id);
 assert.notEqual(enriched.reviewToken,old.reviewToken);
 assert.equal(enriched.item.placeEvidence[0].sourceRef,item.sourceRef);
 assert.deepEqual(enriched.item.placeEvidence[0].point,{latitude:40,longitude:-3});
 assert.equal(f.a.listBookingInboxItems().length,1);
 assert.throws(()=>f.a.confirmBookingReview(confirm(old)),{code:'BOOKING_REVIEW_STALE'});
 const changed=html.replace('"latitude":40','"latitude":41');
 assert.deepEqual(ingestBookingMail(f.db,{...envelope,deliveryId:'different-point',html:changed},allowed),{added:0,duplicate:true});
 assert.equal(f.a.listBookingInboxItems().length,1);
 assert.deepEqual(f.a.readBookingReview(item.id),enriched);
 assert.deepEqual(f.b.listBookingInboxItems(),[]);
});

test('association read contract permits unlink of a cancelled booking and exposes only required fields',t=>{
 const f=setup(t),alias=f.a.issueBookingMailAlias(null,domain);
 const cancelled={...hotel,reservationStatus:'ReservationCancelled'};
 ingestBookingMail(f.db,{recipient:alias.address,deliveryId:'cancelled-association',channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(cancelled)+'</script>'},{domain,key:Buffer.alloc(32,8),clock:()=>now,prepareAssociations:true});
 const item=f.a.listBookingInboxItems()[0];
 assert.ok(item.association.issues.includes('reported_cancelled'));
 assert.throws(()=>f.a.readBookingReview(item.id),{status:409});
 const before=f.a.get('a'),read=f.a.readBookingAssociation(item.id);
 assertSchema('BookingAssociationRead',read);
 assert.deepEqual(read.item,{id:item.id,status:'pending_link',association:item.association});
 assert.throws(()=>f.b.readBookingAssociation(item.id),{status:404});
 assert.throws(()=>f.a.readBookingAssociation('missing'),{status:404});
 for(const invalid of ['', '   ', 'x'.repeat(129), '<x>', 'a\n']){
  assert.throws(()=>f.a.readBookingAssociation(invalid),{status:400});
 }
 assert.equal(f.a.unlinkBookingAssociation({id:item.id,associationRevision:read.item.association.associationRevision,reviewToken:read.reviewToken,confirm:true}).providerMutation,false);
 assert.throws(()=>f.a.readBookingAssociation(item.id),{status:409});
 assert.deepEqual(f.a.get('a'),before);
});
