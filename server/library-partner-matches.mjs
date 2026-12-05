// Public product mappings only: no private trip, traveler or booking identifiers.
import {randomUUID} from 'node:crypto';
const DAY=86400000;
const fail=code=>Object.assign(Error(code),{code});
const itemId=x=>typeof x==='string'&&/^(venue|session):[a-f0-9]{64}$/.test(x);
const partnerId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x);
const productRef=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=500&&!/[\x00-\x1f\x7f]/.test(x);
const dossier=x=>typeof x==='string'&&/^dossier-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const only=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
export function createLibraryPartnerMatches({db,transaction,current,purge,itemRow,snapshot,excluded,audit,role}){
 db.exec("CREATE TABLE IF NOT EXISTS public_partner_matches(id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES public_index_items(id) ON DELETE CASCADE,partner_id TEXT NOT NULL,product_ref TEXT NOT NULL,dossier_ref TEXT NOT NULL,snapshot TEXT NOT NULL,editor TEXT NOT NULL,approver TEXT,verified_at INTEGER,expires_at INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','approved')),UNIQUE(item_id,partner_id,product_ref)); CREATE INDEX IF NOT EXISTS public_partner_matches_item ON public_partner_matches(item_id,status,expires_at)");
 const get=id=>db.prepare('SELECT * FROM public_partner_matches WHERE id=?').get(id);
 function inTransaction(fn){
  return transaction(()=>{
   const now=current();
   purge(now);
   db.prepare('DELETE FROM public_partner_matches WHERE expires_at<=?').run(now);
   return fn(now);
  });
 }
 function active(r,item,now){
  return !!item&&r.status==='approved'&&r.expires_at>now&&r.snapshot===snapshot(item)&&!excluded(item,now);
 }
 function assertRole(p,required){
  if(!role(p,required)){
   throw fail('INDEX_PARTNER_FORBIDDEN');
  }
 }
 function readMatch(r,now){
  const item=itemRow(r.item_id),stale=!item||r.snapshot!==snapshot(item)||excluded(item,now);
  return {id:r.id,itemId:r.item_id,partnerId:r.partner_id,productRef:r.product_ref,dossierRef:r.dossier_ref,matchedBy:r.editor,approvedBy:r.approver,verifiedAt:r.verified_at===null?null:new Date(r.verified_at).toISOString(),expiresAt:new Date(r.expires_at).toISOString(),status:stale?'stale':r.status,published:active(r,item,now)};
 }
 function stagePartnerMatch(p,input){
  assertRole(p,'library_editor');
  if(!only(input,['itemId','partnerId','productRef','dossierRef'])||!itemId(input.itemId)||!partnerId(input.partnerId)||!productRef(input.productRef)||!dossier(input.dossierRef)){
   throw fail('INDEX_PARTNER_INPUT_INVALID');
  }
  return inTransaction(now=>{
   const item=itemRow(input.itemId);
   if(!item||excluded(item,now)){
    throw fail('INDEX_PARTNER_ITEM_UNAVAILABLE');
   }
   if(db.prepare('SELECT 1 FROM public_partner_matches WHERE item_id=? AND partner_id=? AND product_ref=?').get(input.itemId,input.partnerId,input.productRef)){
    throw fail('INDEX_PARTNER_DUPLICATE');
   }
   if(Number(db.prepare('SELECT COUNT(*) AS n FROM public_partner_matches').get().n)>=10000){
    throw fail('INDEX_PARTNER_CAPACITY');
   }
   const id=randomUUID(),expiry=Math.min(item.expires_at,now+7*DAY);
   db.prepare("INSERT INTO public_partner_matches(id,item_id,partner_id,product_ref,dossier_ref,snapshot,editor,expires_at,status) VALUES(?,?,?,?,?,?,?,?,'pending')").run(id,item.id,input.partnerId,input.productRef,input.dossierRef,snapshot(item),p.id,expiry);
   audit(id,p.id,'partner_match_staged','product_identity_review',now);
   return {id,status:'pending',published:false};
  });
 }
 function listPartnerMatches(p){
  if(!['library_editor','library_approver','library_audit'].some(r=>role(p,r))){
   throw fail('INDEX_PARTNER_FORBIDDEN');
  }
  return inTransaction(now=>{
   const all=role(p,'library_approver')||role(p,'library_audit');
   const rows=all?db.prepare('SELECT * FROM public_partner_matches ORDER BY id LIMIT 200').all():db.prepare('SELECT * FROM public_partner_matches WHERE editor=? ORDER BY id LIMIT 200').all(p.id);
   return {items:rows.map(r=>readMatch(r,now))};
  });
 }
 function decidePartnerMatch(p,id,input){
  assertRole(p,'library_approver');
  if(!only(input,['decision','confirmMatch'])||!['approve','reject'].includes(input.decision)||input.decision==='approve'&&input.confirmMatch!==true){
   throw fail('INDEX_PARTNER_DECISION_INVALID');
  }
  return inTransaction(now=>{
   const r=get(id);
   if(!r||r.status!=='pending'){
    throw fail('INDEX_PARTNER_UNAVAILABLE');
   }
   if(r.editor===p.id){
    throw fail('INDEX_SELF_APPROVAL_FORBIDDEN');
   }
   const approve=input.decision==='approve';
   if(approve){
    const item=itemRow(r.item_id);
    if(!item||r.snapshot!==snapshot(item)||excluded(item,now)){
     throw fail('INDEX_PARTNER_STALE');
    }
    db.prepare("UPDATE public_partner_matches SET status='approved',approver=?,verified_at=?,expires_at=? WHERE id=?").run(p.id,now,Math.min(item.expires_at,now+30*DAY),id);
   }else{
    db.prepare('DELETE FROM public_partner_matches WHERE id=?').run(id);
   }
   audit(id,p.id,approve?'partner_match_approved':'partner_match_rejected','product_identity_review',now);
   return {id,status:approve?'approved':'rejected',published:approve};
  });
 }
 function revokePartnerMatch(p,id){
  assertRole(p,'library_approver');
  return inTransaction(now=>{
   if(db.prepare('DELETE FROM public_partner_matches WHERE id=?').run(id).changes!==1){
    throw fail('INDEX_PARTNER_UNAVAILABLE');
   }
   audit(id,p.id,'partner_match_revoked','product_identity_review',now);
   return {id,status:'revoked',published:false};
  });
 }
 // Trusted internal reader. Never exposed as an unauthenticated catalog API.
 function approvedPartnerMatches(ids){
  if(!Array.isArray(ids)||ids.length>500||ids.some(id=>!itemId(id))){
   throw fail('INDEX_PARTNER_INPUT_INVALID');
  }
  return inTransaction(now=>[...new Set(ids)].flatMap(id=>{
   const item=itemRow(id);
   if(!item||excluded(item,now)){
    return [];
   }
   const body=JSON.parse(item.body);
   const rows=db.prepare("SELECT * FROM public_partner_matches WHERE item_id=? AND status='approved' ORDER BY partner_id,product_ref").all(id);
   return rows.filter(r=>active(r,item,now)).map(r=>({
    itemId:id,destination:item.destination,partnerId:r.partner_id,productRef:r.product_ref,matchedBy:r.editor,verifiedAt:new Date(r.verified_at).toISOString(),
    session:item.kind==='session'?{date:body.date,zone:body.zone,start:body.start,end:body.end}:null
   }));
  }));
 }
 return {stagePartnerMatch,listPartnerMatches,decidePartnerMatch,revokePartnerMatch,approvedPartnerMatches};
}
