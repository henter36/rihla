// Internal adapter for trusted dispatch and verified ingress only.
// The store persists encrypted content; never return text in a receipt.
import {createHmac} from 'node:crypto';
const fail=code=>Object.assign(Error(code),{code});
const identifier=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(x);
const messageId=x=>typeof x==='string'&&x.length<=254&&/^<[^<>\s@]+@[^<>\s@]+>$/.test(x);
export function createBookingCorrespondenceArchive({withStore,key}={}){
 if(typeof withStore!=='function'||!Buffer.isBuffer(key)||key.length!==32){throw fail('BOOKING_ARCHIVE_CONFIG_INVALID')}
 const secret=Buffer.from(key);
 let closed=false;
 function save(ownerId,requestId,direction,externalId,content){
  if(closed||!identifier(ownerId)||!identifier(requestId)){throw fail('BOOKING_ARCHIVE_SCOPE_INVALID')}
  const messageKey=createHmac('sha256',secret).update(JSON.stringify(['rihla-correspondence-v1',ownerId,requestId,direction,externalId])).digest('hex');
  const result=withStore(ownerId,store=>store.archiveBookingMessage({requestId,messageKey,direction,...content}));
  if(!identifier(result?.id)||typeof result.created!=='boolean'){throw fail('BOOKING_ARCHIVE_SAVE_FAILED')}
  return true;
 }
 return Object.freeze({
  archiveOutgoing({ownerId,request,prepared}){
   if(request?.status!=='dispatching'||!identifier(request.attemptId)){throw fail('BOOKING_ARCHIVE_REQUEST_INVALID')}
   const simple=prepared?.message?.Content?.Simple;
   return save(ownerId,request.id,'sent',request.attemptId,{subject:simple?.Subject?.Data??null,text:simple?.Body?.Text?.Data,language:prepared?.language??null});
  },
  archiveIncoming({ownerId,requestId,event}){
   if(!messageId(event?.messageId)){throw fail('BOOKING_ARCHIVE_MESSAGE_ID_INVALID')}
   // Authenticated binding is established by the caller, not these fields.
   return save(ownerId,requestId,'received',event.messageId,{subject:event.subject??null,text:event.text,language:event.language??null});
  },
  close(){closed=true;secret.fill(0)}
 });
}
