// Synthetic input through the parser, isolated SQLite store and private HTTP inbox.
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {ingestBookingMail} from '../server/booking-inbox.mjs';
import api from '../mobile/ui/api-source.cjs';

const domain='mail.rihla.invalid';
const clock=()=>Date.parse('2027-01-01T08:00:00Z');
const hotel={'@context':'https://schema.org','@type':'LodgingReservation',reservationNumber:'SYNTHETIC-603',
  reservationFor:{'@type':'Hotel',name:'Example Hotel',address:{addressLocality:'Istanbul',addressCountry:'TR'}},
  checkinTime:'2027-01-15',checkoutTime:'2027-01-19'};
const path='/me/booking-inbox';

export async function lodgingSnapshots(){
  const fixture=createOwnedSessionFixture({privacyClock:clock});
  fixture.server.listen(0,'127.0.0.1');
  await once(fixture.server,'listening');
  try {
    const base='http://127.0.0.1:'+fixture.server.address().port;
    const [owner,other]=fixture.accounts;
    const read=account=>api.createApiSource({base,token:account.token}).get(path);
    const key=randomBytes(32);
    const address=fixture.inspectOwner(owner.id,store=>store.issueBookingMailAlias(null,domain).address);
    const deliver=reservationStatus=>fixture.inspectOwner(owner.id,(_store,file)=>{
      const db=new DatabaseSync(file);
      try {
        const html='<script type="application/ld+json">'+JSON.stringify({...hotel,reservationStatus})+'</script>';
        return ingestBookingMail(db,{recipient:address,deliveryId:'test-'+reservationStatus,channel:'forward',issuerKey:'synthetic',html},{domain,key,clock});
      } finally {db.close()}
    });
    assert.equal(deliver('ReservationConfirmed').added,1);
    assert.equal(deliver('ReservationConfirmed').duplicate,true);
    const confirmed=await read(owner);
    assert.equal(confirmed.items.length,1);
    assert.deepEqual((await read(other)).items,[]);
    assert.equal(deliver('ReservationCancelled').added,1);
    const cancelled=await read(owner);
    assert.equal(cancelled.items.length,2);
    assert.ok(cancelled.items.every(item=>item.tripSuggestion===null));
    return {confirmed,cancelled};
  } finally {await new Promise(resolve=>fixture.server.close(resolve))}
}
