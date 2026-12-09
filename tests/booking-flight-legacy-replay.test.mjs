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
import {openFixtureDeletionRunner} from '../server/privacy-delete-runner.mjs';
import {sanitizeFixtureBackup} from '../server/privacy-restore.mjs';
import {PRIVACY_GRACE_MS} from '../server/privacy-requests.mjs';

const domain='mail.rihla.invalid',now=Date.parse('2027-01-01T08:00:00Z'),key=Buffer.alloc(32,9);
const issuerKey='synthetic-airline';
const flight={'@context':'https://schema.org','@type':'FlightReservation',reservationNumber:'SYNTHETIC-RETURN',reservationStatus:'ReservationConfirmed',reservationFor:{'@type':'Flight',departureAirport:{iataCode:'MAD',name:'Synthetic departure',address:{addressLocality:'Madrid',addressCountry:'ES'}},arrivalAirport:{iataCode:'RUH',name:'Synthetic arrival',address:{addressLocality:'Riyadh',addressCountry:'SA'}},departureTime:'2027-01-15T20:00:00+01:00',arrivalTime:'2027-01-16T05:00:00+03:00'}};
const html=x=>'<script type="application/ld+json">'+JSON.stringify(x)+'</script>';
const identify=(ownerId,markup,includeFlightSegments)=>{
 const [candidate]=extractStructuredBookingMail(markup,{includeFlightSegments});
 return bookingFactIdentity(key,{ownerId,tripId:null,issuerKey,reference:candidate.reference,extracted:candidate.extracted,reservationState:candidate.reservationState});
};

function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-flight-replay-')),path=join(dir,'live.sqlite'),handles=[];
 t.after(()=>{for(const h of handles.toReversed()){h.close()}rmSync(dir,{recursive:true,force:true})});
 const sessions=openSessions(path,{clock:()=>now});handles.push(sessions);
 sessions.provision('owner_A');sessions.provision('owner_B');
 const a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),b=openOwnedStore(path,{ownerId:'owner_B',clock:()=>now});handles.push(a,b);
 const aa=a.issueBookingMailAlias(null,domain),bb=b.issueBookingMailAlias(null,domain);
 const db=new DatabaseSync(path);handles.push(db);
 const ingest=(input,options={})=>ingestBookingMail(db,input,{domain,key,clock:()=>now,...options});
 const message={recipient:aa.address,channel:'forward',deliveryId:'original',issuerKey,html:html(flight)};
 return {a,b,db,ingest,message,bb,dir,path};
}
test('rehearse segment migration against persisted legacy inbox facts without changing a review card',t=>{
 const {a,b,db,ingest,message,bb}=fixture(t);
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

const revisedFlight=()=>html({...flight,reservationFor:{...flight.reservationFor,departureTime:'2027-01-15T21:00:00+01:00'}});
const segments={includeFlightSegments:true,prepareAssociations:true};
const trip=id=>({id,revision:1,destination:'Riyadh',routes:[],days:['2027-01-15','2027-01-16','2027-01-17'].map((date,i)=>({id:'d'+i,date,zone:'Asia/Riyadh',start:540,end:1140,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]}))});
const confirm=(store,itemId,tripId)=>({id:itemId,tripId,baseRevision:1,reviewToken:store.readBookingReview(itemId).reviewToken,confirm:true});

test('enriched replay preserves an approved legacy card and stages distinct departure evidence for review',t=>{
 const {a,b,db,ingest,message,bb}=fixture(t);
 a.create(trip('trip-a'));
 assert.deepEqual(ingest({...message,includeFlightSegments:true}),{added:1,duplicate:false});
 const legacy=a.listBookingInboxItems()[0];
 assert.equal(legacy.extracted.flightSegments,undefined);
 const review=a.readBookingReview(legacy.id);
 a.confirmBookingReview({id:legacy.id,tripId:'trip-a',baseRevision:1,reviewToken:review.reviewToken,confirm:true});
 const read=db.prepare('SELECT body,dedup_key,trip_id FROM owned_booking_inbox WHERE owner_id=? AND id=?');
 const approved=read.get('owner_A',legacy.id),before=a.get('trip-a');
 assert.deepEqual(ingest({...message,deliveryId:'enriched'},segments),{added:1,duplicate:false});
 const next=a.listBookingInboxItems().find(item=>item.id!==legacy.id);
 assert.equal(next.status,'pending_link');
 assert.equal(next.review,undefined);
 assert.equal(next.association,undefined);
 assert.match(next.summary,/تحتاج مراجعة مع حجز سابق/);
 assert.equal(next.extracted.flightSegments[0].departureAt,'2027-01-15T19:00:00.000Z');
 const identity=identify('owner_A',message.html,true);
 assert.equal(read.get('owner_A',next.id).dedup_key,identity.legacy+':'+identity.exact);
 assert.throws(()=>a.confirmBookingReview(confirm(a,next.id,'trip-a')),{code:'BOOKING_REVIEW_TRIP_CONFLICT'});
 assert.deepEqual(read.get('owner_A',legacy.id),approved);
 const token=a.readBookingReview(next.id).reviewToken;
 assert.deepEqual(ingest({...message,channel:'gmail',deliveryId:'same-segments'},segments),{added:0,duplicate:true});
 assert.equal(a.readBookingReview(next.id).reviewToken,token);
 assert.deepEqual(ingest({...message,deliveryId:'changed',html:revisedFlight()},segments),{added:1,duplicate:false});
 assert.equal(a.listBookingInboxItems().length,3);
 assert.deepEqual(read.get('owner_A',legacy.id),approved);
 assert.deepEqual(a.get('trip-a'),before);
 assert.throws(()=>b.readBookingReview(next.id),{status:404});
 assert.deepEqual(ingest({...message,recipient:bb.address},segments),{added:1,duplicate:false});
 const receipt=a.generatePrivacyExport({kind:'export',confirm:true}),exported=a.readPrivacyExport(receipt.id);
 assert.equal(exported.bookingInboxItems.length,3);
 assert.equal(exported.bookingInboxItems.filter(item=>item.extracted.flightSegments).length,2);
 assert.equal(JSON.stringify(exported).includes('dedup_key'),false);
});

test('an enriched first delivery anchors the legacy key without duplicating either replay mode',t=>{
 const {a,db,ingest,message}=fixture(t);
 assert.deepEqual(ingest(message,segments),{added:1,duplicate:false});
 const original=a.listBookingInboxItems()[0];
 assert.equal(original.extracted.flightSegments[0].departureAt,'2027-01-15T19:00:00.000Z');
 const row=db.prepare('SELECT dedup_key FROM owned_booking_inbox WHERE owner_id=? AND id=?').get('owner_A',original.id);
 assert.equal(row.dedup_key,identify('owner_A',message.html,true).legacy);
 const review=a.readBookingReview(original.id);
 assert.deepEqual(ingest({...message,deliveryId:'legacy-changed',channel:'gmail',html:revisedFlight()},{canRetainPlaceEvidence:()=>true}),{added:0,duplicate:true});
 assert.deepEqual(a.listBookingPlaceEvidence(),[]);
 assert.deepEqual(ingest({...message,deliveryId:'enriched-replay'},segments),{added:0,duplicate:true});
 assert.equal(a.readBookingReview(original.id).reviewToken,review.reviewToken);
 assert.deepEqual(ingest({...message,deliveryId:'legacy-same',channel:'gmail'},{canRetainPlaceEvidence:()=>true}),{added:0,duplicate:true});
 const enrichedReview=a.readBookingReview(original.id);
 assert.ok(enrichedReview.item.placeEvidence.length>0);
 assert.notEqual(enrichedReview.reviewToken,review.reviewToken);
 assert.deepEqual(ingest({...message,deliveryId:'changed',html:revisedFlight()},segments),{added:1,duplicate:false});
 assert.deepEqual(ingest({...message,deliveryId:'changed-replay',html:revisedFlight()},segments),{added:0,duplicate:true});
 assert.equal(a.listBookingInboxItems().length,2);
 assert.equal(a.readBookingReview(original.id).reviewToken,enrichedReview.reviewToken);
});

test('a compatible observation cannot be approved twice in either order or another trip',t=>{
 const {a,b,ingest,message,bb}=fixture(t);
 a.create(trip('trip-a'));a.create(trip('trip-a2'));b.create(trip('trip-b'));
 ingest(message);
 const old=a.listBookingInboxItems()[0];
 const oldReview=confirm(a,old.id,'trip-a2');
 ingest({...message,deliveryId:'enriched'},segments);
 const enriched=a.listBookingInboxItems().find(x=>x.id!==old.id);
 a.confirmBookingReview(confirm(a,enriched.id,'trip-a'));
 assert.throws(()=>a.confirmBookingReview(oldReview),{code:'BOOKING_REVIEW_TRIP_CONFLICT'});
 assert.equal(a.listBookingInboxItems().filter(x=>x.status==='linked').length,1);
 ingest({...message,recipient:bb.address},segments);
 const other=b.listBookingInboxItems()[0];
 assert.equal(b.confirmBookingReview(confirm(b,other.id,'trip-b')).status,'linked');
});

test('erasure and restored backups remove all flight observations and preserve another owner',t=>{
 const {a,b,db,ingest,message,bb,dir,path}=fixture(t);
 ingest(message);
 ingest({...message,deliveryId:'enriched'},segments);
 ingest({...message,deliveryId:'changed',html:revisedFlight()},segments);
 ingest({...message,recipient:bb.address},segments);
 const staged=join(dir,'staged.sqlite'),journalPath=join(dir,'journal.sqlite');
 db.prepare('VACUUM INTO ?').run(staged);
 const later=now+PRIVACY_GRACE_MS;
 const runner=openFixtureDeletionRunner(path,{clock:()=>later,key,journalPath,createJournal:true});
 try{
  a.receivePrivacyRequest({kind:'delete',confirm:true});
  assert.deepEqual(runner.run(),{completed:1,failed:0});
  assert.deepEqual(a.listBookingInboxItems(),[]);
  assert.equal(b.listBookingInboxItems().length,1);
  assert.equal(sanitizeFixtureBackup(staged,{backupCreatedAt:now,now:later,journalPath,key}).removedAccounts,1);
  const restored=new DatabaseSync(staged);
  try{
   const rows=restored.prepare('SELECT owner_id,body FROM owned_booking_inbox').all();
   assert.deepEqual(rows.map(row=>row.owner_id),['owner_B']);
   assert.equal(JSON.parse(rows[0].body).extracted.flightSegments.length,1);
   const correlations=restored.prepare('SELECT owner_id FROM owned_booking_flight_correlations').all();
   assert.deepEqual(correlations.map(row=>row.owner_id),['owner_B']);
   assert.deepEqual(db.prepare('SELECT owner_id FROM owned_booking_flight_correlations').all().map(row=>row.owner_id),['owner_B']);
  }finally{restored.close()}
 }finally{runner.close()}
});

test('explicit replacement preserves the prior reviewed observation and changes only the local active booking',t=>{
 const {a,b,db,ingest,message}=fixture(t);
 a.create(trip('trip-a'));
 ingest(message);
 const old=a.listBookingInboxItems()[0];
 const approved=a.confirmBookingReview(confirm(a,old.id,'trip-a'));
 ingest({...message,deliveryId:'new-departure'},segments);
 const candidate=a.listBookingInboxItems().find(x=>x.id!==old.id);
 const input={previousId:old.id,replacementId:candidate.id,tripId:'trip-a',baseRevision:1};
 const before=a.get('trip-a'),snapshot=a.listBookingInboxItems();
 const preview=a.previewFlightReplacement(input);
 assert.deepEqual(preview.previous,approved);
 assert.equal(preview.replacement.id,candidate.id);
 assert.equal(preview.replacement.status,'pending_link');
 assert.equal(preview.providerMutation,false);
 assert.deepEqual(a.listBookingInboxItems(),snapshot);
 assert.throws(()=>b.previewFlightReplacement(input),{status:404});
 const acceptance={...input,previewToken:preview.previewToken,confirm:true};
 assert.throws(()=>a.acceptFlightReplacement({...acceptance,confirm:false}),{status:400});
 assert.throws(()=>a.acceptFlightReplacement({...acceptance,previewToken:'0'.repeat(64)}),{code:'BOOKING_REPLACEMENT_STALE'});
 assert.deepEqual(a.listBookingInboxItems(),snapshot);
 const result=a.acceptFlightReplacement(acceptance);
 assert.equal(result.previous.status,'dismissed');
 assert.deepEqual(result.previous.extracted,approved.extracted);
 assert.deepEqual(result.previous.review,approved.review);
 assert.equal(result.previous.reportedState,approved.reportedState);
 assert.equal(result.replacement.status,'linked');
 assert.equal(result.replacement.review.tripId,'trip-a');
 assert.equal(result.replacement.extracted.flightSegments[0].departureAt,'2027-01-15T19:00:00.000Z');
 assert.equal(result.itineraryChanged,false);
 assert.equal(result.providerMutation,false);
 assert.deepEqual(a.get('trip-a'),before);
 assert.equal(a.listBookingInboxItems().filter(x=>x.status==='linked').length,1);
 assert.throws(()=>a.acceptFlightReplacement(acceptance),{status:409});
 assert.deepEqual(ingest({...message,deliveryId:'legacy-replay'}),{added:0,duplicate:true});
 assert.deepEqual(ingest({...message,deliveryId:'segment-replay'},segments),{added:0,duplicate:true});
 assert.equal(a.listBookingInboxItems().filter(x=>x.status==='linked').length,1);
 const receipt=a.generatePrivacyExport({kind:'export',confirm:true}),out=a.readPrivacyExport(receipt.id);
 assert.equal(out.bookingInboxItems.length,2);
 assert.equal(out.bookingInboxItems.find(x=>x.id===old.id).status,'dismissed');
 assert.equal(JSON.stringify(out).includes('dedup_key'),false);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_booking_inbox WHERE owner_id=?').get('owner_A').n,2);
});

test('replacement rejects stale revision, changed evidence and an unrelated booking',t=>{
 const {a,ingest,message}=fixture(t);
 a.create(trip('trip-a'));
 ingest(message);
 const old=a.listBookingInboxItems()[0];
 a.confirmBookingReview(confirm(a,old.id,'trip-a'));
 ingest({...message,deliveryId:'new-departure'},segments);
 const candidate=a.listBookingInboxItems().find(x=>x.id!==old.id);
 const input={previousId:old.id,replacementId:candidate.id,tripId:'trip-a',baseRevision:1};
 const preview=a.previewFlightReplacement(input);
 ingest({...message,deliveryId:'unrelated',html:message.html.replace('SYNTHETIC-RETURN','UNRELATED')},segments);
 const unrelated=a.listBookingInboxItems().find(x=>x.id!==old.id&&x.id!==candidate.id);
 assert.throws(()=>a.previewFlightReplacement({...input,replacementId:unrelated.id}),{status:409});
 ingest({...message,deliveryId:'with-place'}, {...segments,canRetainPlaceEvidence:()=>true});
 assert.throws(()=>a.acceptFlightReplacement({...input,previewToken:preview.previewToken,confirm:true}),{code:'BOOKING_REPLACEMENT_STALE'});
 const fresh=a.previewFlightReplacement(input);
 const before=a.get('trip-a');
 assert.equal(a.save({...before,revision:2},1),true);
 assert.throws(()=>a.acceptFlightReplacement({...input,previewToken:fresh.previewToken,confirm:true}),{status:409});
 assert.equal(a.listBookingInboxItems().filter(x=>x.status==='linked').length,1);
 assert.equal(a.listBookingInboxItems().find(x=>x.id===old.id).status,'linked');
});

test('trusted correlation identifies potential updates across arrival changes and forwarding scopes without merging',t=>{
 const {a,b,db,ingest,message,bb}=fixture(t);
 a.create(trip('trip-a'));b.create(trip('trip-b'));
 ingest(message);
 const old=a.listBookingInboxItems()[0];
 assert.deepEqual(a.listPossibleFlightMatches(old.id),[]);
 a.confirmBookingReview(confirm(a,old.id,'trip-a'));
 // Only a match under the historical scope can recover the old reference.
 ingest({...message,deliveryId:'annotate-original'},segments);
 const current=a.listBookingInboxItems().find(x=>x.id!==old.id);
 assert.deepEqual(a.listPossibleFlightMatches(old.id).map(x=>x.id),[current.id]);
 const scoped=a.issueBookingMailAlias('trip-a',domain);
 const changed=html({...flight,reservationFor:{...flight.reservationFor,arrivalTime:'2027-01-16T07:00:00+03:00'}});
 assert.deepEqual(ingest({...message,recipient:scoped.address,deliveryId:'arrival-change',html:changed},segments),{added:1,duplicate:false});
 const update=a.listBookingInboxItems().find(x=>![old.id,current.id].includes(x.id));
 assert.equal(update.status,'pending_link');
 assert.equal(update.association,undefined);
 assert.match(update.summary,/تحتاج مراجعة مع حجز سابق/);
 assert.deepEqual(new Set(a.listPossibleFlightMatches(update.id).map(x=>x.id)),new Set([old.id,current.id]));
 assert.equal(a.listBookingInboxItems().find(x=>x.id===old.id).status,'linked');
 assert.deepEqual(ingest({...message,recipient:scoped.address,deliveryId:'arrival-replay',html:changed},segments),{added:0,duplicate:true});
 ingest({...message,recipient:bb.address},segments);
 const other=b.listBookingInboxItems()[0];
 assert.deepEqual(b.listPossibleFlightMatches(other.id),[]);
 assert.throws(()=>b.listPossibleFlightMatches(old.id),{status:404});
 ingest({...message,deliveryId:'different-issuer',issuerKey:'other-airline',html:changed},segments);
 const unrelated=a.listBookingInboxItems().find(x=>![old.id,current.id,update.id].includes(x.id));
 assert.deepEqual(a.listPossibleFlightMatches(unrelated.id),[]);
 const receipt=a.generatePrivacyExport({kind:'export',confirm:true}),out=a.readPrivacyExport(receipt.id);
 assert.equal(out.bookingInboxItems.length,4);
 assert.equal(JSON.stringify(out).includes('correlation_key'),false);
 assert.equal(JSON.stringify(out).includes('SYNTHETIC-RETURN'),false);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_booking_flight_correlations WHERE owner_id=?').get('owner_A').n,4);
});

test('unverified issuer or absent reference never establishes a cross-scope flight correlation',t=>{
 const {a,db,ingest,message}=fixture(t);
 a.create(trip('trip-a'));
 const scoped=a.issueBookingMailAlias('trip-a',domain);
 for(const [i,recipient] of [message.recipient,scoped.address].entries()){
  ingest({...message,recipient,deliveryId:'no-ref-'+i,html:html({...flight,reservationNumber:undefined})},segments);
  ingest({...message,recipient,deliveryId:'no-issuer-'+i,issuerKey:undefined},segments);
 }
 assert.equal(a.listBookingInboxItems().length,4);
 for(const item of a.listBookingInboxItems()){assert.deepEqual(a.listPossibleFlightMatches(item.id),[])}
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_booking_flight_correlations').get().n,0);
});
