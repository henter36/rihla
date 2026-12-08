import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {bookingFactIdentity} from '../server/booking-fact-identity.mjs';
const key=Buffer.alloc(32,9);
const base={ownerId:'owner-a',tripId:'trip-a',issuerKey:'trusted-issuer',reference:'private-ref',reservationState:'reported_confirmed',extracted:{kind:'flight',title:'RUH → IST',city:'Istanbul',startDate:'2027-01-15',startTime:180,method:'structured_markup',unverifiedFields:['endDate']}};
const withSegment=(departureAt)=>({...base,extracted:{...base.extracted,flightSegments:[{id:'segment-1',departureAt,arrivalAt:'2027-01-15T00:00:00Z'}]}});
test('historical identity remains byte-for-byte compatible with existing inbox HMAC',()=>{
 const expected=createHmac('sha256',key).update(JSON.stringify(['booking-facts-v1',[base.ownerId,base.tripId,base.issuerKey,base.reference,base.extracted,base.reservationState]])).digest('hex');
 assert.deepEqual(bookingFactIdentity(key,base),{exact:expected,legacy:null});
 const enriched=bookingFactIdentity(key,withSegment('2027-01-14T20:00:00Z'));
 assert.equal(enriched.legacy,expected);
 assert.notEqual(enriched.exact,expected);
});
test('changed departure remains a distinct observation even if arrival and legacy facts match',()=>{
 const a=bookingFactIdentity(key,withSegment('2027-01-14T20:00:00Z'));
 const b=bookingFactIdentity(key,withSegment('2027-01-14T21:00:00Z'));
 assert.equal(a.legacy,b.legacy);
 assert.notEqual(a.exact,b.exact);
 assert.deepEqual(bookingFactIdentity(key,withSegment('2027-01-14T20:00:00Z')),a);
});
test('both identities remain isolated by owner, bound trip, issuer, reference and reported state',()=>{
 const input=withSegment('2027-01-14T20:00:00Z'),original=bookingFactIdentity(key,input);
 for(const change of [{ownerId:'owner-b'},{tripId:null},{issuerKey:'other-issuer'},{reference:'other-ref'},{reservationState:'reported_cancelled'}]){
  const result=bookingFactIdentity(key,{...input,...change});
  assert.notEqual(result.exact,original.exact);
  assert.notEqual(result.legacy,original.legacy);
 }
});
