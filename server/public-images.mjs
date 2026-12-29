// Public image metadata, independent license review and trusted original
// bytes when permitted. No binary downloads, proxying or remote requests.
import {randomUUID,createHash} from 'node:crypto';
import {createPublicImagePayloads} from './public-image-payloads.mjs';
const DAY=86400000,MAX=10000;
const fail=code=>Object.assign(Error(code),{code});
const only=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const key=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const id=x=>typeof x==='string'&&/^(venue|session):[a-f0-9]{64}$/.test(x);
const dossier=x=>typeof x==='string'&&/^dossier-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const stamp=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(x)&&Number.isFinite(Date.parse(x))?Date.parse(x):null;
const host=x=>typeof x==='string'&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(x)&&x.length<=253;
const path=x=>typeof x==='string'&&/^\/[A-Za-z0-9/_~.+-]*$/.test(x)&&!x.includes('..')&&(x==='/'||!x.endsWith('/'));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const role=(p,r)=>typeof p?.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(p.id)&&Array.isArray(p.roles)&&p.roles.includes(r);
function licensedURL(raw,g){
 try{
  if(!text(raw,2000))return null;
  const u=new URL(raw);
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&!u.pathname.includes('%')&&u.hostname===g.host&&(g.pathPrefix==='/'||u.pathname===g.pathPrefix||u.pathname.startsWith(g.pathPrefix+'/'))?u.href:null;
 }catch{return null}
}
// Only re-observation of identical venue facts can carry an approved image.
// Sessions, source/policy changes, and even ambiguous name changes take the
// existing invalidation path.
function sameVenueRefresh(before,next){
 if(before?.kind!=='venue'||next.kind!=='venue'||before.policy_fingerprint!==next.p.fingerprint||before.checked>=next.checked)return false;
 return JSON.stringify({...JSON.parse(before.body),checkedAt:next.body.checkedAt})===JSON.stringify(next.body);
}
export function imagePolicyTemplate(){return {version:1,grants:[]}}
function grantsFor(policy){
 if(!only(policy,['version','grants'])||policy.version!==1||!Array.isArray(policy.grants)||policy.grants.length>60)throw fail('IMAGE_POLICY_INVALID');
 const grants=new Map();
 for(const g of policy.grants){
  if(!only(g,['id','host','pathPrefix','licenseLabel','permissionBasis','approvedUntil','metadataStorage','remoteDisplay','binaryStorage','reuse'])||!key(g.id)||grants.has(g.id)||!host(g.host)||!path(g.pathPrefix)||!text(g.licenseLabel,160)||!text(g.permissionBasis,1000)||stamp(g.approvedUntil)===null||['metadataStorage','remoteDisplay','binaryStorage','reuse'].some(k=>typeof g[k]!=='boolean')||!g.metadataStorage)throw fail('IMAGE_POLICY_INVALID');
  // Restricted provider photos must use their separately reviewed live
  // integration, not this catalog. Never bypass via stored photo references.
  if(/(?:^|\.)(?:google(?:\.[a-z]{2,3}){1,2}|googleapis\.com|gstatic\.com|googleusercontent\.com|goo\.gl|ggpht\.com)$/.test(g.host))throw fail('IMAGE_RESTRICTED_SOURCE');
  const canonical={id:g.id,host:g.host,pathPrefix:g.pathPrefix,licenseLabel:g.licenseLabel,permissionBasis:g.permissionBasis,approvedUntil:g.approvedUntil,metadataStorage:g.metadataStorage,remoteDisplay:g.remoteDisplay,binaryStorage:g.binaryStorage,reuse:g.reuse};
  grants.set(g.id,{...canonical,until:stamp(g.approvedUntil),fingerprint:hash(canonical)});
 }
 return grants;
}
// Uses the existing index transaction and source lifecycle. Absence of an
// image policy disables access, not an implicit authorization or revocation.
export function createPublicImages({db,policy,current,transaction,purge,itemRow,snapshot,excluded,audit}){
 const grants=policy===undefined?null:grantsFor(policy);
 db.exec(`CREATE TABLE IF NOT EXISTS public_images(
 id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES public_index_items(id) ON DELETE CASCADE,
 snapshot TEXT NOT NULL,grant_id TEXT NOT NULL,fingerprint TEXT NOT NULL,url TEXT NOT NULL,
 source_url TEXT NOT NULL,attribution TEXT NOT NULL,dossier_ref TEXT NOT NULL,
 quality INTEGER NOT NULL,editor TEXT NOT NULL,expires_at INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','approved')),approver TEXT,
 UNIQUE(item_id,url));
 CREATE INDEX IF NOT EXISTS public_images_item ON public_images(item_id);
 CREATE TRIGGER IF NOT EXISTS public_images_invalidate_update BEFORE UPDATE ON public_index_items
 WHEN OLD.body<>NEW.body OR OLD.policy_fingerprint<>NEW.policy_fingerprint OR OLD.expires_at<>NEW.expires_at
 BEGIN DELETE FROM public_images WHERE item_id=OLD.id; END;`);
 const payloads=createPublicImagePayloads(db);
 function clean(now){
  purge(now);
  db.prepare('DELETE FROM public_images WHERE expires_at<=?').run(now);
  if(!grants)return;
  for(const r of db.prepare('SELECT DISTINCT grant_id,fingerprint FROM public_images').all()){
   const g=grants.get(r.grant_id);
   if(!g||g.until<=now||g.fingerprint!==r.fingerprint)db.prepare('DELETE FROM public_images WHERE grant_id=? AND fingerprint=?').run(r.grant_id,r.fingerprint);
  }
 }
 function configured(){if(!grants)throw fail('IMAGE_POLICY_UNAVAILABLE')}
 function approvedPayloadRow(imageId,now){
  const r=db.prepare("SELECT * FROM public_images WHERE id=? AND status='approved'").get(imageId);
  const item=r&&itemRow(r.item_id),grant=r&&grants?.get(r.grant_id);
  return item&&grant&&grant.binaryStorage&&r.snapshot===snapshot(item)&&!excluded(item,now)?{r,grant}:null;
 }
 function reusableMedia(imageId,now,read,itemIds=null){
  const approved=approvedPayloadRow(imageId,now);
  if(!approved?.grant.reuse||itemIds&&!itemIds.includes(approved.r.item_id))return null;
  const payload=read(imageId);
  return payload?{...payload,imageId,itemId:approved.r.item_id,url:approved.r.url,sourceUrl:approved.r.source_url,
   attribution:approved.r.attribution,licenseLabel:approved.grant.licenseLabel,validUntil:new Date(approved.r.expires_at).toISOString()}:null;
 }
 function reusablePayload(imageId,now,itemIds=null){return reusableMedia(imageId,now,payloads.read,itemIds)}
 function* orderedStoredImages(itemIds){
  const available=db.prepare("SELECT i.id FROM public_images i JOIN public_image_payloads p ON p.image_id=i.id WHERE i.item_id=? AND i.status='approved' ORDER BY i.quality DESC,i.id");
  for(const itemId of new Set(itemIds))for(const {id:imageId} of available.all(itemId))yield imageId;
 }
 // Called within the catalog's identity-resolution transaction, with only
 // item IDs derived from the current subject and independent source evidence.
 function reusableForItemsInTransaction(itemIds,now){
  if(!grants)return null;
  clean(now);
  for(const imageId of orderedStoredImages(itemIds)){
   const payload=reusablePayload(imageId,now);
   if(payload)return payload;
  }
  return null;
 }
 // Every alternative keeps its own attribution. Never materialize bytes here.
 function describeForItemsInTransaction(itemIds,now){
  if(!grants)return [];
  clean(now);
  const descriptors=[];
  for(const imageId of orderedStoredImages(itemIds)){
   const descriptor=reusableMedia(imageId,now,payloads.describe);
   if(descriptor)descriptors.push(descriptor);
  }
  return descriptors;
 }
 // A trusted host may request a specific descriptor it previously issued.
 // Resolve the current authorized item set first, with no unrelated fallback.
 function exactPayloadForItemsInTransaction(itemIds,now,imageId){
  if(!grants)return null;
  clean(now);
  return reusablePayload(imageId,now,itemIds);
 }
 function admin(p){if(!role(p,'image_editor')&&!role(p,'image_approver'))throw fail('IMAGE_FORBIDDEN');configured()}
 function view(r){const g=grants.get(r.grant_id);return {id:r.id,itemId:r.item_id,sourceUrl:r.source_url,url:r.url,attribution:r.attribution,licenseLabel:g.licenseLabel,rights:{remoteDisplay:g.remoteDisplay,binaryStorage:g.binaryStorage,reuse:g.reuse},quality:r.quality,expiresAt:new Date(r.expires_at).toISOString(),status:r.status,dossierRef:r.dossier_ref,editorId:r.editor}}
 function displayForItemsInTransaction(itemIds,now){
  const result=new Map();
  if(!grants)return result;
  clean(now);
  for(const itemId of new Set(itemIds)){
   const item=itemRow(itemId);
   if(!item||excluded(item,now))continue;
   const rows=db.prepare("SELECT * FROM public_images WHERE item_id=? AND status='approved' ORDER BY quality DESC,id").all(itemId)
    .filter(r=>r.snapshot===snapshot(item)&&grants.get(r.grant_id)?.remoteDisplay)
    .slice(0,6).map(r=>({id:r.id,url:r.url,sourceUrl:r.source_url,attribution:r.attribution,licenseLabel:grants.get(r.grant_id).licenseLabel,validUntil:new Date(r.expires_at).toISOString(),delivery:'remote_only',referrerPolicy:'no-referrer'}));
   if(rows.length)result.set(itemId,rows);
  }
  return result;
 }
 // A refresh is already inside the index write transaction. Keep the old
 // invalidation trigger for every update; restore only the exact approved
 // rows whose source and image rights are still valid. No new approval,
 // no extended image expiry and no second transaction or storage.
 function writePreservingApprovedVenueImages(before,next,write){
  if(!grants||!sameVenueRefresh(before,next))return write();
  const now=current();
  const rows=db.prepare("SELECT * FROM public_images WHERE item_id=? AND status='approved' AND snapshot=? AND expires_at>?").all(before.id,snapshot(before),now);
  const eligible=rows.filter(row=>{
   const grant=grants.get(row.grant_id);
   return grant&&grant.until>now&&grant.fingerprint===row.fingerprint;
  });
  if(!eligible.length)return write();
  return payloads.preserve(eligible.map(row=>row.id),()=>{
   const result=write();
   const updated=itemRow(next.id),updatedSnapshot=snapshot(updated);
   const restore=db.prepare('INSERT INTO public_images(id,item_id,snapshot,grant_id,fingerprint,url,source_url,attribution,dossier_ref,quality,editor,expires_at,status,approver) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
   for(const row of eligible){
    restore.run(row.id,row.item_id,updatedSnapshot,row.grant_id,row.fingerprint,row.url,row.source_url,row.attribution,row.dossier_ref,row.quality,row.editor,Math.min(row.expires_at,updated.expires_at),row.status,row.approver);
   }
   return result;
  });
 }
 return Object.freeze({
  writePreservingApprovedVenueImages,
  displayForItemsInTransaction,
  reusableForItemsInTransaction,
  describeForItemsInTransaction,
  exactPayloadForItemsInTransaction,
  // Internal aggregate for the quality report, in the caller's transaction.
  coverageInTransaction(now){
   if(!grants)return {configured:false,displayableIds:new Set()};
   clean(now);
   const displayableIds=new Set();
   for(const r of db.prepare("SELECT item_id,grant_id,snapshot FROM public_images WHERE status='approved'").all()){
    const item=itemRow(r.item_id);
    if(item&&grants.get(r.grant_id)?.remoteDisplay&&snapshot(item)===r.snapshot&&!excluded(item,now))displayableIds.add(item.id);
   }
   return {configured:true,displayableIds};
  },
  imageGrantOptions(principal){
   if(!role(principal,'image_editor'))throw fail('IMAGE_FORBIDDEN');
   if(!grants)return {items:[],configured:false};
   const now=current();
   return {configured:true,items:[...grants.values()].filter(g=>g.until>now).map(g=>({id:g.id,host:g.host,pathPrefix:g.pathPrefix,licenseLabel:g.licenseLabel,remoteDisplay:g.remoteDisplay,expiresAt:new Date(g.until).toISOString()}))};
  },
  proposeImage(principal,input){
   if(!role(principal,'image_editor'))throw fail('IMAGE_FORBIDDEN');configured();
   if(!only(input,['itemId','grantId','url','sourceUrl','attribution','dossierRef','quality','expiresAt'])||!id(input.itemId)||!key(input.grantId)||!text(input.attribution,240)||!dossier(input.dossierRef)||!Number.isInteger(input.quality)||input.quality<1||input.quality>5)throw fail('IMAGE_INPUT_INVALID');
   const now=current(),g=grants.get(input.grantId),expires=stamp(input.expiresAt);
   if(!g||g.until<=now||!licensedURL(input.url,g)||!licensedURL(input.sourceUrl,g)||expires===null||expires<=now)throw fail('IMAGE_RIGHTS_UNAVAILABLE');
   return transaction(()=>{
    clean(now);
    const item=itemRow(input.itemId);if(!item)throw fail('IMAGE_ITEM_UNAVAILABLE');
    if(db.prepare('SELECT 1 FROM public_images WHERE item_id=? AND url=?').get(item.id,licensedURL(input.url,g)))throw fail('IMAGE_DUPLICATE');
    if(Number(db.prepare('SELECT COUNT(*) AS n FROM public_images').get().n)>=MAX)throw fail('IMAGE_CAPACITY');
    const imageId=randomUUID();
    const until=Math.min(expires,g.until,item.expires_at,now+90*DAY);
    db.prepare('INSERT INTO public_images(id,item_id,snapshot,grant_id,fingerprint,url,source_url,attribution,dossier_ref,quality,editor,expires_at,status,approver) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)').run(imageId,item.id,snapshot(item),g.id,g.fingerprint,licensedURL(input.url,g),licensedURL(input.sourceUrl,g),input.attribution,input.dossierRef,input.quality,principal.id,until,'pending');
    audit(imageId,principal.id,'image_proposed','license_and_identity_review',now);
    return {id:imageId,status:'pending',displayable:false};
   });
  },
  listImages(principal){
   admin(principal);const now=current();
   return transaction(()=>{
    clean(now);
    const rows=role(principal,'image_approver')?db.prepare('SELECT * FROM public_images ORDER BY expires_at,id LIMIT 200').all():db.prepare('SELECT * FROM public_images WHERE editor=? ORDER BY expires_at,id LIMIT 200').all(principal.id);
    return rows.map(view);
   });
  },
  decideImage(principal,imageId,input){
   if(!role(principal,'image_approver'))throw fail('IMAGE_FORBIDDEN');configured();
   if(typeof imageId!=='string'||!only(input,['decision','confirmRights','confirmIdentity'])||!['approve','reject'].includes(input.decision)||input.decision==='approve'&&(input.confirmRights!==true||input.confirmIdentity!==true))throw fail('IMAGE_INPUT_INVALID');
   const now=current(),result=transaction(()=>{
    clean(now);const r=db.prepare("SELECT * FROM public_images WHERE id=? AND status='pending'").get(imageId);
    if(!r)return null;
    if(r.editor===principal.id)throw fail('INDEX_SELF_APPROVAL_FORBIDDEN');
    const item=itemRow(r.item_id);
    if(!item||snapshot(item)!==r.snapshot)throw fail('IMAGE_ITEM_STALE');
    if(input.decision==='approve')db.prepare("UPDATE public_images SET status='approved',approver=? WHERE id=?").run(principal.id,imageId);
    else db.prepare('DELETE FROM public_images WHERE id=?').run(imageId);
    audit(imageId,principal.id,input.decision==='approve'?'image_approved':'image_rejected','license_and_identity_review',now);
    return {id:imageId,status:input.decision==='approve'?'approved':'rejected',displayable:input.decision==='approve'&&grants.get(r.grant_id).remoteDisplay&&!excluded(item,now)};
   });
   if(!result)throw fail('IMAGE_UNAVAILABLE');return result;
  },
  revokeImage(principal,imageId){
   if(!role(principal,'image_approver'))throw fail('IMAGE_FORBIDDEN');configured();
   const now=current();
   return transaction(()=>{
    clean(now);
    if(!db.prepare('DELETE FROM public_images WHERE id=?').run(imageId).changes)throw fail('IMAGE_UNAVAILABLE');
    audit(imageId,principal.id,'image_revoked','license_or_identity_recheck',now);
    return {status:'revoked',displayable:false};
   });
  },
  listDisplayImages(itemId){
   if(!id(itemId))throw fail('IMAGE_INPUT_INVALID');
   if(!grants)return [];
   const now=current();
   return transaction(()=>displayForItemsInTransaction([itemId],now).get(itemId)??[]);
  },
  // Trusted server-side source adapter only, never browser/HTTP/model input.
  // Retention and reuse are separate rights; no extra approval per payload.
  storeTrustedPublicImageBinary({imageId,url,mimeType,bytes}={}){
   configured();
   if(typeof imageId!=='string'||typeof url!=='string')throw fail('IMAGE_BINARY_INVALID');
   const now=current();
   return transaction(()=>{
    clean(now);
    const approved=approvedPayloadRow(imageId,now);
    if(!approved||url!==approved.r.url)throw fail('IMAGE_BINARY_RIGHTS_UNAVAILABLE');
    return payloads.store(imageId,bytes,mimeType,now);
   });
  },
  readReusablePublicImageBinary(imageId){
   if(!grants||typeof imageId!=='string')return null;
   const now=current();
   return transaction(()=>{
    clean(now);
    return reusablePayload(imageId,now);
   });
  },
  purgeImages(){configured();return transaction(()=>{clean(current());return {status:'purged'}})}
 });
}
