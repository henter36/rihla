import test from 'node:test';
import assert from 'node:assert/strict';
import {createBookingMessageCrypto} from '../server/booking-message-crypto.mjs';
const now=Date.parse('2027-01-01'),c={ownerId:'owner_A',requestId:'r1',messageId:'m1',direction:'incoming',createdAt:now,expiresAt:now+86400000};
const a=Buffer.alloc(32,1),b=Buffer.alloc(32,2);
const content='تم تأكيد الحجز لثلاثة أشخاص. Confirmed.\n19:00.';
const open=(t,activeKeyId='v1',keys=new Map([['v1',a]]))=>{
 const crypto=createBookingMessageCrypto({activeKeyId,keys});t.after(()=>crypto.close());return crypto;
};
test('encrypts multilingual plain text with unique nonces and no plaintext envelope',t=>{
 const crypto=open(t),first=crypto.encrypt(content,c),second=crypto.encrypt(content,c);
 assert.notEqual(first.nonce,second.nonce);assert.notEqual(first.ciphertext,second.ciphertext);
 assert.ok(!JSON.stringify(first).includes(content));assert.equal(crypto.decrypt(first,c,{now}),content);
});
test('authenticates all ownership, request, direction and retention metadata',t=>{
 const crypto=open(t),sealed=crypto.encrypt(content,c);
 for(const changes of [{ownerId:'owner_B'},{requestId:'r2'},{messageId:'m2'},{direction:'outgoing'},{createdAt:now-1},{expiresAt:c.expiresAt+1}]){
  assert.throws(()=>crypto.decrypt(sealed,{...c,...changes},{now}),{code:'BOOKING_MESSAGE_AUTH_FAILED'});
 }
 assert.throws(()=>crypto.decrypt(sealed,c,{now:c.expiresAt}),{code:'BOOKING_MESSAGE_EXPIRED'});
});
test('rejects tampering, unknown keys, malformed envelope and oversized content',t=>{
 const crypto=open(t),sealed=crypto.encrypt(content,c);
 const altered=Buffer.from(sealed.ciphertext,'base64');altered[0]^=1;
 assert.throws(()=>crypto.decrypt({...sealed,ciphertext:altered.toString('base64')},c,{now}),{code:'BOOKING_MESSAGE_AUTH_FAILED'});
 assert.throws(()=>crypto.decrypt({...sealed,keyId:'v2'},c,{now}),{code:'BOOKING_MESSAGE_KEY_UNAVAILABLE'});
 assert.throws(()=>crypto.decrypt({...sealed,nonce:'bad'},c,{now}),{code:'BOOKING_MESSAGE_CIPHERTEXT_INVALID'});
 assert.throws(()=>crypto.encrypt('x'.repeat(65537),c),{code:'BOOKING_MESSAGE_CONTENT_INVALID'});
 assert.throws(()=>crypto.encrypt('x\0y',c),{code:'BOOKING_MESSAGE_CONTENT_INVALID'});
});
test('key rotation preserves old read access while new envelopes use active key',t=>{
 const old=open(t),sealed=old.encrypt(content,c),rotated=open(t,'v2',new Map([['v1',a],['v2',b]]));
 assert.equal(rotated.decrypt(sealed,c,{now}),content);
 assert.equal(rotated.encrypt(content,c).keyId,'v2');
 const retired=open(t,'v2',new Map([['v2',b]]));
 assert.throws(()=>retired.decrypt(sealed,c,{now}),{code:'BOOKING_MESSAGE_KEY_UNAVAILABLE'});
});
