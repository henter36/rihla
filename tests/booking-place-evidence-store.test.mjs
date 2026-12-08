import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {initializeBookingInbox} from '../server/booking-inbox.mjs';
import {initializeBookingPlaceEvidence,bookingPlaceEvidenceAccess} from '../server/booking-place-evidence-store.mjs';
const body=JSON.stringify({status:'pending_link',extracted:{kind:'lodging'}});
const token=createHash('sha256').update(body).digest('hex');
const evidence={role:'lodging',name:'Synthetic hotel',iataCode:null,address:{streetAddress:'10 Example Street',postalCode:'12345',city:'Madrid',region:null,country:'ES'},point:{latitude:40,longitude:-3},source:'reservation_markup',sourceRef:'mail:synthetic',retention:'allowed',reviewRequired:true};
function setup(t){
 const db=new DatabaseSync(':memory:');
 db.exec('PRAGMA foreign_keys=ON; CREATE TABLE owned_trips(owner_id TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(owner_id,id))');
 initializeBookingInbox(db);initializeBookingPlaceEvidence(db);
 const put=db.prepare('INSERT INTO owned_booking_inbox VALUES(?,?,?,?,?,?)');
 put.run('A','same',null,0,'a',body);put.run('B','same',null,0,'b',body);
 t.after(()=>db.close());
 return {db,a:bookingPlaceEvidenceAccess(db,'A'),b:bookingPlaceEvidenceAccess(db,'B')};
}
test('original evidence is owner-scoped, retained without modifying legacy booking body, and exportable',t=>{
 const {a,b,db}=setup(t);
 assert.deepEqual(a.stageBookingPlaceEvidence('same',token,[evidence]),[evidence]);
 assert.deepEqual(a.readBookingPlaceEvidence('same'),[evidence]);
 assert.deepEqual(b.readBookingPlaceEvidence('same'),[]);
 assert.deepEqual(a.listBookingPlaceEvidence(),[{bookingItemId:'same',evidence:[evidence]}]);
 assert.deepEqual(b.listBookingPlaceEvidence(),[]);
 assert.equal(db.prepare('SELECT body FROM owned_booking_inbox WHERE owner_id=? AND id=?').get('A','same').body,body);
});
test('reject provider content, unresolved rights, invalid coordinate, duplicate role and stale evidence',t=>{
 const {a}=setup(t);
 for(const change of [{source:'provider_candidate'},{retention:'unresolved'},{point:{latitude:91,longitude:0}},{sourceRef:null},{rawPayload:'do not store'}]){
  assert.throws(()=>a.stageBookingPlaceEvidence('same',token,[{...evidence,...change}]),{code:'BOOKING_PLACE_EVIDENCE_INVALID'});
 }
 assert.throws(()=>a.stageBookingPlaceEvidence('same',token,[evidence,evidence]),{code:'BOOKING_PLACE_EVIDENCE_AMBIGUOUS'});
 assert.throws(()=>a.stageBookingPlaceEvidence('same','0'.repeat(64),[evidence]),{code:'BOOKING_PLACE_EVIDENCE_STALE'});
 assert.deepEqual(a.readBookingPlaceEvidence('same'),[]);
 a.stageBookingPlaceEvidence('same',token,[evidence]);
 assert.throws(()=>a.stageBookingPlaceEvidence('same',token,[evidence]),{code:'BOOKING_PLACE_EVIDENCE_STALE'});
});
test('deleting the source booking cascades to evidence without affecting another owner',t=>{
 const {a,b,db}=setup(t);
 a.stageBookingPlaceEvidence('same',token,[evidence]);b.stageBookingPlaceEvidence('same',token,[evidence]);
 db.prepare('DELETE FROM owned_booking_inbox WHERE owner_id=? AND id=?').run('A','same');
 assert.deepEqual(a.listBookingPlaceEvidence(),[]);
 assert.throws(()=>a.readBookingPlaceEvidence('same'),{status:404});
 assert.deepEqual(b.readBookingPlaceEvidence('same'),[evidence]);
});
