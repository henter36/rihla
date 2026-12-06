// Encryption for plain-text booking correspondence. The caller owns the
// trusted account scope, authorization, retention and key lifecycle.
// No secrets are loaded from disk or supplied by an HTTP client.
import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto';
const fail=code=>Object.assign(Error(code),{code});
const MAX_BYTES=64*1024,MAX_TIME=8640000000000000;
const keyId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(x);
const identifier=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=MAX_TIME;
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function context(c){
 if(!exact(c,['ownerId','requestId','messageId','direction','createdAt','expiresAt'])||![c.ownerId,c.requestId,c.messageId].every(identifier)||!['outgoing','incoming'].includes(c.direction)||!time(c.createdAt)||!time(c.expiresAt)||c.expiresAt<=c.createdAt){throw fail('BOOKING_MESSAGE_CONTEXT_INVALID')}
 return [c.ownerId,c.requestId,c.messageId,c.direction,c.createdAt,c.expiresAt];
}
function aad(c,id){
 return Buffer.from(JSON.stringify(['rihla-booking-message-v1',id,...context(c)]));
}
function validContent(value){
 return typeof value==='string'&&value.trim().length>0&&Buffer.byteLength(value)<=MAX_BYTES&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
}
function decode(value,limit){
 if(typeof value!=='string'||value.length>Math.ceil(limit/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(value)){throw fail('BOOKING_MESSAGE_CIPHERTEXT_INVALID')}
 const buffer=Buffer.from(value,'base64');
 if(buffer.toString('base64')!==value||buffer.length>limit){throw fail('BOOKING_MESSAGE_CIPHERTEXT_INVALID')}
 return buffer;
}
export function createBookingMessageCrypto({activeKeyId,keys}={}){
 if(!keyId(activeKeyId)||!(keys instanceof Map)||!keys.has(activeKeyId)||keys.size<1){throw fail('BOOKING_MESSAGE_KEY_CONFIG_INVALID')}
 for(const [id,key] of keys){
  if(!keyId(id)||!Buffer.isBuffer(key)||key.length!==32){throw fail('BOOKING_MESSAGE_KEY_CONFIG_INVALID')}
 }
 const secrets=new Map([...keys].map(([id,key])=>[id,Buffer.from(hkdfSync('sha256',key,Buffer.from('rihla-booking-message-v1'),'aes-256-gcm:'+id,32))]));
 let closed=false;
 function secret(id){
  if(closed){throw fail('BOOKING_MESSAGE_CRYPTO_CLOSED')}
  if(!secrets.has(id)){throw fail('BOOKING_MESSAGE_KEY_UNAVAILABLE')}
  return secrets.get(id);
 }
 return Object.freeze({
  encrypt(value,c){
   if(!validContent(value)){throw fail('BOOKING_MESSAGE_CONTENT_INVALID')}
   const associated=aad(c,activeKeyId),nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',secret(activeKeyId),nonce);
   cipher.setAAD(associated);
   const ciphertext=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
   return {version:1,keyId:activeKeyId,nonce:nonce.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')};
  },
  decrypt(envelope,c,{now=Date.now()}={}){
   if(!exact(envelope,['version','keyId','nonce','tag','ciphertext'])||envelope.version!==1||!keyId(envelope.keyId)){throw fail('BOOKING_MESSAGE_CIPHERTEXT_INVALID')}
   const associated=aad(c,envelope.keyId);
   if(!time(now)||now>=c.expiresAt){throw fail('BOOKING_MESSAGE_EXPIRED')}
   const key=secret(envelope.keyId),nonce=decode(envelope.nonce,12),tag=decode(envelope.tag,16),ciphertext=decode(envelope.ciphertext,MAX_BYTES);
   if(nonce.length!==12||tag.length!==16||!ciphertext.length){throw fail('BOOKING_MESSAGE_CIPHERTEXT_INVALID')}
   const decipher=createDecipheriv('aes-256-gcm',key,nonce);
   decipher.setAAD(associated);decipher.setAuthTag(tag);
   let plaintext;
   try{plaintext=Buffer.concat([decipher.update(ciphertext),decipher.final()])}
   catch{throw fail('BOOKING_MESSAGE_AUTH_FAILED')}
   try{
    const result=plaintext.toString('utf8');
    if(!validContent(result)){throw fail('BOOKING_MESSAGE_CONTENT_INVALID')}
    return result;
   }finally{plaintext.fill(0)}
  },
  close(){closed=true;for(const value of secrets.values()){value.fill(0)}secrets.clear()}
 });
}
