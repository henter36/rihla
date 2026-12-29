// Internal original-byte storage. A licensed reference and authorization are
// supplied by the image catalog; this module has no network or HTTP surface.
import {createHash} from 'node:crypto';

const MAX_STORED_IMAGE_BYTES=16*1024*1024;
const fail=code=>Object.assign(new Error(code),{code});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

function matchesRasterHeader(bytes,mimeType){
 switch(mimeType){
  case 'image/png':return bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  case 'image/jpeg':return bytes.subarray(0,3).equals(Buffer.from([255,216,255]));
  case 'image/gif':return ['GIF87a','GIF89a'].some(header=>bytes.subarray(0,6).equals(Buffer.from(header)));
  case 'image/webp':return bytes.subarray(0,4).equals(Buffer.from('RIFF'))&&bytes.subarray(8,12).equals(Buffer.from('WEBP'));
  default:return false;
 }
}
export function createPublicImagePayloads(db){
 db.exec(`CREATE TABLE IF NOT EXISTS public_image_payloads(
 image_id TEXT PRIMARY KEY REFERENCES public_images(id) ON DELETE CASCADE,
 sha256 TEXT NOT NULL,mime_type TEXT NOT NULL,received_at INTEGER NOT NULL,bytes BLOB NOT NULL);
 CREATE TEMP TABLE IF NOT EXISTS public_image_payloads_refresh(
 image_id TEXT PRIMARY KEY,sha256 TEXT NOT NULL,mime_type TEXT NOT NULL,received_at INTEGER NOT NULL,bytes BLOB NOT NULL);`);
 function store(imageId,bytes,mimeType,now){
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>MAX_STORED_IMAGE_BYTES||!matchesRasterHeader(bytes,mimeType))throw fail('IMAGE_BINARY_INVALID');
  const sha256=digest(bytes),prior=db.prepare('SELECT sha256,mime_type,length(bytes) AS size FROM public_image_payloads WHERE image_id=?').get(imageId);
  if(prior){
   if(prior.sha256!==sha256||prior.mime_type!==mimeType||prior.size!==bytes.length||!read(imageId))throw fail('IMAGE_BINARY_CONFLICT');
   return {status:'unchanged',sha256,mimeType,size:bytes.length};
  }
  db.prepare('INSERT INTO public_image_payloads VALUES(?,?,?,?,?)').run(imageId,sha256,mimeType,now,bytes);
  return {status:'stored',sha256,mimeType,size:bytes.length};
 }
 // Metadata is not proof that the stored bytes still decode or match their hash.
 function describe(imageId){
  const row=db.prepare('SELECT sha256,mime_type,received_at,length(bytes) AS size FROM public_image_payloads WHERE image_id=? AND length(bytes) BETWEEN 1 AND ?').get(imageId,MAX_STORED_IMAGE_BYTES);
  if(!row||!/^[a-f0-9]{64}$/.test(row.sha256)||!['image/png','image/jpeg','image/gif','image/webp'].includes(row.mime_type))return null;
  return {sha256:row.sha256,mimeType:row.mime_type,receivedAt:new Date(row.received_at).toISOString(),size:row.size};
 }
 function read(imageId){
  const row=db.prepare('SELECT sha256,mime_type,received_at,bytes FROM public_image_payloads WHERE image_id=? AND length(bytes)<=?').get(imageId,MAX_STORED_IMAGE_BYTES);
  if(!row)return null;
  const bytes=Buffer.from(row.bytes);
  if(digest(bytes)!==row.sha256||!matchesRasterHeader(bytes,row.mime_type))return null;
  return {sha256:row.sha256,mimeType:row.mime_type,receivedAt:new Date(row.received_at).toISOString(),bytes};
 }
 // The catalog already invalidates and restores exact approved references
 // inside a single write transaction. Keep their payloads in SQLite only for
 // that operation, rather than loading every image into JavaScript memory.
 function preserve(imageIds,write){
  if(!imageIds.length)return write();
  db.prepare('DELETE FROM public_image_payloads_refresh').run();
  db.prepare('INSERT INTO public_image_payloads_refresh SELECT * FROM public_image_payloads WHERE image_id IN (SELECT value FROM json_each(?))').run(JSON.stringify(imageIds));
  try{
   const result=write();
   db.prepare('INSERT INTO public_image_payloads SELECT p.* FROM public_image_payloads_refresh p JOIN public_images i ON i.id=p.image_id').run();
   return result;
  }finally{db.prepare('DELETE FROM public_image_payloads_refresh').run()}
 }
 return Object.freeze({store,read,describe,preserve});
}
