import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openFixturePublicIndex} from '../server/public-index.mjs';

// Actual original 1x1 raster bytes from an explicitly synthetic fixture.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQSm4FAAHNARMaV+YbAAAAAElFTkSuQmCC','base64');
const day=86400000,initial=Date.parse('2027-01-03T12:00:00Z');
const url='https://photos.example.org/public/museum.png',mimeType='image/png';
const editor={id:'editor',roles:['image_editor']},approver={id:'approver',roles:['image_approver']};
const policy={version:1,policies:[{id:'source',host:'example.org',pathPrefix:'/places',permission:'operator_reviewed_storage_allowed',
 permissionBasis:'synthetic test',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true}]};
const grant={id:'licensed',host:'photos.example.org',pathPrefix:'/public',licenseLabel:'Synthetic',
 permissionBasis:'synthetic test',approvedUntil:'2027-01-10T00:00:00Z',metadataStorage:true,remoteDisplay:false,binaryStorage:true,reuse:true};
const imagePolicy={version:1,grants:[grant]},accept={decision:'approve',confirmRights:true,confirmIdentity:true};
const batch=(checkedAt='2027-01-03T00:00:00Z',name='Museum')=>({version:1,venues:[{policyId:'source',sourceKey:'museum',destination:'City',
 name,aliases:[],city:'City',country:'ES',sourceUrl:'https://example.org/places/museum',checkedAt}],sessions:[]});
function setup(t,ip=imagePolicy){
 const dir=mkdtempSync(join(tmpdir(),'rihla-payload-')),path=join(dir,'index.sqlite');
 let now=initial,db=openFixturePublicIndex(path,policy,{imagePolicy:ip,clock:()=>now});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 const itemId=db.importBatch(batch()).venues[0];
 function propose(imageUrl=url){
  return db.proposeImage(editor,{itemId,grantId:grant.id,url:imageUrl,sourceUrl:'https://photos.example.org/public/museum',
   attribution:'Synthetic photographer',dossierRef:'dossier-'+randomUUID(),quality:4,expiresAt:'2027-01-09T00:00:00Z'}).id;
 }
 function store(imageId,extra={}){return db.storeTrustedPublicImageBinary({imageId,url,mimeType,bytes:png,...extra})}
 function rows(){
  const raw=new DatabaseSync(path,{readOnly:true});
  try{return raw.prepare('SELECT image_id,sha256,length(bytes) AS size FROM public_image_payloads ORDER BY image_id').all()}
  finally{raw.close()}
 }
 return {path,itemId,get db(){return db},propose,store,rows,advance:ms=>now+=ms,
  reopen(next=imagePolicy){db.close();db=openFixturePublicIndex(path,policy,{imagePolicy:next,clock:()=>now})},
  reopenWithoutPolicy(){db.close();db=openFixturePublicIndex(path,policy,{clock:()=>now})},
  approve:imageId=>db.decideImage(approver,imageId,accept)};
}

test('stores actual unchanged bytes once and reuses them after restart without changing remote display',t=>{
 const h=setup(t),imageId=h.propose();
 assert.throws(()=>h.store(imageId),{code:'IMAGE_BINARY_RIGHTS_UNAVAILABLE'});
 h.approve(imageId);
 const expected=createHash('sha256').update(png).digest('hex');
 assert.throws(()=>h.store(imageId,{url:'https://photos.example.org/public/other.png'}),{code:'IMAGE_BINARY_RIGHTS_UNAVAILABLE'});
 const first=h.store(imageId),again=h.store(imageId);
 assert.deepEqual(first,{status:'stored',mimeType,sha256:expected,size:png.length});
 assert.deepEqual(again,{...first,status:'unchanged'});
 assert.equal(h.rows().length,1);
 h.reopen();
 const stored=h.db.readReusablePublicImageBinary(imageId);
 assert.deepEqual(stored.bytes,png);assert.equal(stored.sha256,expected);
 assert.equal(stored.itemId,h.itemId);assert.equal(stored.attribution,'Synthetic photographer');
 assert.equal(stored.sourceUrl,'https://photos.example.org/public/museum');
 assert.deepEqual(h.db.listDisplayImages(h.itemId),[]);
 assert.doesNotMatch(JSON.stringify(h.db.listImages(approver)),/bytes|iVBOR/);
 const changed=Buffer.from(png);changed[changed.length-1]^=1;
 assert.throws(()=>h.store(imageId,{bytes:changed}),{code:'IMAGE_BINARY_CONFLICT'});
 assert.deepEqual(h.db.readReusablePublicImageBinary(imageId).bytes,png);
});

test('separates binary retention, reuse and remote display, rejects unknown formats and oversized payloads',t=>{
 const h=setup(t,{version:1,grants:[{...grant,binaryStorage:false,remoteDisplay:true}]});
 const remote=h.propose();h.approve(remote);
 assert.throws(()=>h.store(remote),{code:'IMAGE_BINARY_RIGHTS_UNAVAILABLE'});
 assert.equal(h.db.listDisplayImages(h.itemId)[0].delivery,'remote_only');
 h.reopen({version:1,grants:[{...grant,reuse:false}]});
 const stored=h.propose();h.approve(stored);
 assert.equal(h.store(stored).status,'stored');assert.equal(h.db.readReusablePublicImageBinary(stored),null);
 assert.equal(h.rows().length,1);
 h.reopen();
 const imageId=h.propose();h.approve(imageId);
 for(const invalid of [{bytes:'not a buffer'},{mimeType:'image/svg+xml',bytes:Buffer.from('<svg/>')},{mimeType:'image/jpeg'},
  {bytes:Buffer.alloc(16*1024*1024+1)},{bytes:Buffer.alloc(0)}]){
  assert.throws(()=>h.store(imageId,invalid),{code:'IMAGE_BINARY_INVALID'});
 }
 assert.equal(h.rows().length,0);
 h.store(imageId);
 h.reopenWithoutPolicy();assert.equal(h.db.readReusablePublicImageBinary(imageId),null);
 assert.equal(h.rows().length,1); // missing configuration is not revocation
 h.reopen({version:1,grants:[]});assert.equal(h.db.readReusablePublicImageBinary(imageId),null);
 assert.equal(h.rows().length,0);
});

test('refresh of identical venue preserves exact bytes; changed identity, revocation and expiry remove payloads',t=>{
 const h=setup(t),first=h.propose(),otherUrl='https://photos.example.org/public/other.png',second=h.propose(otherUrl);
 h.approve(first);h.approve(second);h.store(first);h.store(second,{url:otherUrl});
 h.advance(day);
 h.db.importBatch(batch('2027-01-04T00:00:00Z'));h.reopen();
 assert.equal(h.rows().length,2);
 assert.deepEqual(h.db.readReusablePublicImageBinary(first).bytes,png);
 h.db.revokeImage(approver,first);assert.equal(h.db.readReusablePublicImageBinary(first),null);
 assert.deepEqual(h.rows().map(x=>x.image_id),[second]);
 h.advance(day);
 h.db.importBatch(batch('2027-01-05T00:00:00Z','Different Museum'));
 assert.equal(h.db.readReusablePublicImageBinary(second),null);assert.equal(h.rows().length,0);
 const later=h.propose();h.approve(later);h.store(later);
 h.advance(5*day);assert.equal(h.db.readReusablePublicImageBinary(later),null);assert.equal(h.rows().length,0);
});

test('an unsuccessful identical refresh rolls back bytes and approval together',t=>{
 const h=setup(t),imageId=h.propose();h.approve(imageId);h.store(imageId);h.advance(day);
 const raw=new DatabaseSync(h.path);
 try{
  raw.exec("CREATE TRIGGER fail_payload_restore BEFORE INSERT ON public_image_payloads BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.throws(()=>h.db.importBatch(batch('2027-01-04T00:00:00Z')));
  assert.deepEqual(h.db.readReusablePublicImageBinary(imageId).bytes,png);
  raw.exec('DROP TRIGGER fail_payload_restore');
  h.db.importBatch(batch('2027-01-04T00:00:00Z'));
  assert.deepEqual(h.db.readReusablePublicImageBinary(imageId).bytes,png);
 }finally{raw.close()}
});

test('temporary place exclusion hides but does not change bytes; corrupted content is not returned or silently replaced',t=>{
 const h=setup(t),imageId=h.propose();h.approve(imageId);h.store(imageId);
 const libEditor={id:'lib-editor',roles:['library_editor']},libApprover={id:'lib-approver',roles:['library_approver']};
 const exclusion=h.db.proposeExclusion(libEditor,{itemId:h.itemId,reason:'safety_review',until:'2027-01-05T00:00:00Z'});
 h.db.decideExclusion(libApprover,exclusion.id,{decision:'approve',confirmScope:true});
 assert.equal(h.db.readReusablePublicImageBinary(imageId),null);assert.throws(()=>h.store(imageId),{code:'IMAGE_BINARY_RIGHTS_UNAVAILABLE'});
 assert.equal(h.rows().length,1);
 h.db.revokeExclusion(libApprover,exclusion.id);
 assert.deepEqual(h.db.readReusablePublicImageBinary(imageId).bytes,png);
 const raw=new DatabaseSync(h.path);
 try{
  const changed=Buffer.from(png);changed[changed.length-1]^=1;
  raw.prepare('UPDATE public_image_payloads SET bytes=? WHERE image_id=?').run(changed,imageId);
  assert.equal(h.db.readReusablePublicImageBinary(imageId),null);
  assert.throws(()=>h.store(imageId),{code:'IMAGE_BINARY_CONFLICT'});
 }finally{raw.close()}
 h.db.revokeImage(approver,imageId);assert.equal(h.rows().length,0);
});
