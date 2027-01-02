import {createLibraryPartnerMatches} from './library-partner-matches.mjs';
// Public index: reviewed publication and trusted, source-authorized venue intake.
// Storage and outbound search-hint permissions are distinct, fail closed.
import {DatabaseSync} from 'node:sqlite';
import {createPublicImages} from './public-images.mjs';
import {publicPageQueryAllowed,validatePageQueryRule} from './public-source-url.mjs';
import {createPublicPlaceIdentityRegistry} from './public-place-identity.mjs';
import {cityKey,countryKey} from './public-place-names.mjs';
import {diagnoseLibrary} from './library-quality.mjs';
import {createHash,randomInt,randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync} from 'node:fs';
import {dirname,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
const DAY=86400000,MAX_ROWS=10000,MAX_DRAFTS=1000;
const libraryRole=(p,r)=>typeof p?.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(p.id)&&Array.isArray(p.roles)&&p.roles.includes(r);
const fallback=fileURLToPath(new URL('../.rihla-research/public-index.sqlite',import.meta.url));
const fail=code=>Object.assign(Error(code),{code});
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const text=(x,max=240)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const key=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(x);
const norm=x=>x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function modelVenueLabelKeys(b){
 return [b.name,...b.aliases].map(name=>JSON.stringify([norm(b.city),norm(b.country),norm(name)]));
}
const mediaNameKey=(city,name)=>JSON.stringify([cityKey(city),norm(name)]);
function mediaVenueDirectory(rows){
 const names=new Map(),pages=new Map();
 function append(map,key,row){
  if(!map.has(key))map.set(key,[]);
  map.get(key).push(row);
 }
 for(const {body} of rows){
  const venue=JSON.parse(body);
  for(const key of new Set([venue.name,...venue.aliases].map(name=>mediaNameKey(venue.city,name))))append(names,key,venue);
  append(pages,venue.sourceUrl,venue);
 }
 return {names,pages};
}
function mediaNameMatches(city,label,names){
 const exact=names.get(mediaNameKey(city,label))??[];
 // A composed label can identify a venue only if both complete names
 // occur in the same observation. Keep exact matches in the ambiguity check.
 const pair=/^([^()]+)\(([^()]+)\)$/u.exec(norm(label));
 if(!pair)return exact;
 const first=names.get(mediaNameKey(city,pair[1]))??[];
 const second=new Set(names.get(mediaNameKey(city,pair[2]))??[]);
 return [...new Set([...exact,...first.filter(venue=>second.has(venue))])];
}
function mediaSourceUrls(values){
 const urls=new Set();
 for(const value of values){
  try{
   const url=new URL(value);
   if(text(value,2000)&&url.protocol==='https:'&&!url.username&&!url.password&&!url.hash)urls.add(url.href);
  }catch{/* A malformed or unavailable citation authorizes nothing. */}
 }
 return urls;
}
function reviewedMediaBranch(venues,identityFor){
 const identities=venues.map(venue=>identityFor(venue.id));
 const canonical=identities[0]?.canonicalPlaceId;
 return Boolean(canonical)&&identities.every(identity=>identity?.branchIdentityVerified===true&&identity.canonicalPlaceId===canonical);
}
function mediaCandidates(input,{names,pages},identityFor){
 if(!only(input,['name','city','country','sourceUrls'])||!text(input.name)||!text(input.city,120)||
  !(input.country===null||text(input.country,120))||!Array.isArray(input.sourceUrls))return [];
 const venues=mediaNameMatches(input.city,input.name,names).filter(v=>input.country===null||countryKey(v.country)===countryKey(input.country));
 // No name-only/chain/city fallback. Distinct observations of an ambiguous
 // branch need a current reviewed identity link before sharing an image.
 if(venues.length>1&&!reviewedMediaBranch(venues,identityFor))return [];
 const urls=mediaSourceUrls(input.sourceUrls);
 return venues.filter(v=>urls.has(v.sourceUrl)&&pages.get(v.sourceUrl).length===1).map(v=>v.id);
}
const clock=x=>Number.isSafeInteger(x)&&x>=0;
const stamp=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(x)&&Number.isFinite(Date.parse(x))?Date.parse(x):null;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const time=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
const host=x=>typeof x==='string'&&x.length<=253&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(x);
const prefix=x=>typeof x==='string'&&x.length<=300&&/^\/[A-Za-z0-9/_~.+-]*$/.test(x)&&!x.includes('..')&&(x==='/'||!x.endsWith('/'));
function permittedURL(raw,p){
 try{
  const u=new URL(raw);
  if(!text(raw,2000)||u.protocol!=='https:'||u.username||u.password||u.port||u.hash||u.hostname!==p.host||!(p.pathPrefix==='/'||u.pathname===p.pathPrefix||u.pathname.startsWith(p.pathPrefix+'/'))||u.pathname.includes('%')){
   return null;
  }
  return publicPageQueryAllowed(u,p.pageQuery)?u.href:null;
 }catch{return null}
}
export function policyTemplate(){return {version:1,policies:[]}}
export function validateIndexPolicy(raw){
 if(!only(raw,['version','policies'])||raw.version!==1||!Array.isArray(raw.policies)||raw.policies.length>60)throw fail('INDEX_POLICY_INVALID');
 const seen=new Set(),out=new Map();
 for(const p of raw.policies){
  if(!only(p,['id','host','pathPrefix','permission','permissionBasis','approvedUntil','venueDays','sessionDays','allowSearchHints','pageQuery'])||!key(p.id)||seen.has(p.id)||!host(p.host)||!prefix(p.pathPrefix)||p.permission!=='operator_reviewed_storage_allowed'||!text(p.permissionBasis,1000)||stamp(p.approvedUntil)===null||!Number.isInteger(p.venueDays)||p.venueDays<1||p.venueDays>365||!Number.isInteger(p.sessionDays)||p.sessionDays<1||p.sessionDays>30||typeof p.allowSearchHints!=='boolean')throw fail('INDEX_POLICY_INVALID');
  // Do not use this manual import to circumvent restricted map data storage.
  if(/(?:^|\.)(?:google(?:\.[a-z]{2,3}){1,2}|googleapis\.com|gstatic\.com|googleusercontent\.com|maps\.app\.goo\.gl|goo\.gl)$/.test(p.host))throw fail('INDEX_RESTRICTED_SOURCE');
  seen.add(p.id);
  let pageQuery;
  try{pageQuery=validatePageQueryRule(p.pageQuery,p.pathPrefix,prefix)}catch{throw fail('INDEX_POLICY_INVALID')}
  const canonical={id:p.id,host:p.host,pathPrefix:p.pathPrefix,permission:p.permission,permissionBasis:p.permissionBasis,approvedUntil:p.approvedUntil,venueDays:p.venueDays,sessionDays:p.sessionDays,allowSearchHints:p.allowSearchHints};
  // Present only when configured, so existing policy fingerprints are unchanged.
  // Adding or narrowing the rule is a policy change: observations re-import.
  if(pageQuery)canonical.pageQuery=pageQuery;
  out.set(p.id,{...canonical,fingerprint:hash(canonical),until:stamp(p.approvedUntil)});
 }
 return out;
}
// Preflight the same canonical source grant before a trusted public reader
// sends a GET. Prefer the narrowest applicable grant; equal specificity is
// left unresolved rather than choosing a storage identity arbitrarily.
export function publicIndexSourcePolicy(rawUrl,policy,now){
 if(!clock(now))throw fail('INDEX_CLOCK_INVALID');
 if(typeof rawUrl!=='string'||!rawUrl)return null;
 const matches=[...validateIndexPolicy(policy).values()].filter(p=>p.until>now&&permittedURL(rawUrl,p)===rawUrl)
  .sort((a,b)=>b.pathPrefix.length-a.pathPrefix.length);
 if(!matches.length||matches[0].pathPrefix.length===matches[1]?.pathPrefix.length)return null;
 return matches[0].id;
}
function validateBatch(raw,policies,now){
 if(!only(raw,['version','venues','sessions'])||raw.version!==1||!Array.isArray(raw.venues)||raw.venues.length>200||!Array.isArray(raw.sessions)||raw.sessions.length>500)throw fail('INDEX_BATCH_INVALID');
 const seen=new Set();
 function common(x,kind){
  const p=policies.get(x.policyId),checked=stamp(x.checkedAt);
  if(!p||p.until<=now||checked===null||checked>now||!permittedURL(x.sourceUrl,p))throw fail('INDEX_STORAGE_NOT_AUTHORIZED');
  const expiresAt=Math.min(p.until,checked+(kind==='venue'?p.venueDays:p.sessionDays)*DAY);
  if(expiresAt<=now)throw fail('INDEX_OBSERVATION_EXPIRED');
  if(!key(x.sourceKey)||!text(x.destination,200)||!text(x.name))throw fail('INDEX_ITEM_INVALID');
  return {p,checked,expiresAt};
 }
 const venues=raw.venues.map(x=>{
  if(!only(x,['policyId','sourceKey','destination','name','aliases','city','country','sourceUrl','checkedAt'])||!text(x.city,120)||!text(x.country,120)||!Array.isArray(x.aliases)||x.aliases.length>12||x.aliases.some(a=>!text(a)))throw fail('INDEX_VENUE_INVALID');
  const c=common(x,'venue'),id='venue:'+hash([c.p.id,x.sourceKey]);
  if(seen.has(id)){
   throw fail('INDEX_DUPLICATE_ITEM');
  }
  seen.add(id);
  return {...c,id,kind:'venue',destination:norm(x.destination),parent:null,body:{id,name:x.name,aliases:[...new Map(x.aliases.map(a=>[norm(a),a])).values()],city:x.city,country:x.country,sourceUrl:permittedURL(x.sourceUrl,c.p),checkedAt:x.checkedAt,policyId:c.p.id,sourceKey:x.sourceKey}};
 });
 const sessions=raw.sessions.map(x=>{
  if(!only(x,['policyId','sourceKey','destination','name','venueId','date','zone','start','end','sourceUrl','checkedAt'])||typeof x.venueId!=='string'||!/^venue:[a-f0-9]{64}$/.test(x.venueId)||!date(x.date)||!time(x.start)||!time(x.end)||x.end<=x.start||!text(x.zone,100))throw fail('INDEX_SESSION_INVALID');
  try{new Intl.DateTimeFormat('en',{timeZone:x.zone})}catch{throw fail('INDEX_SESSION_INVALID')}
  const c=common(x,'session'),id='session:'+hash([c.p.id,x.sourceKey,x.venueId,x.date,x.zone,x.start,x.end]);
  if(seen.has(id)){
   throw fail('INDEX_DUPLICATE_ITEM');
  }
  seen.add(id);
  return {...c,id,kind:'session',destination:norm(x.destination),parent:x.venueId,body:{id,name:x.name,venueId:x.venueId,date:x.date,zone:x.zone,start:x.start,end:x.end,sourceUrl:permittedURL(x.sourceUrl,c.p),checkedAt:x.checkedAt,policyId:c.p.id,sourceKey:x.sourceKey}};
 });
 return [...venues,...sessions];
}
// Shared normalization for the recommendation ledger; does not grant ledger rights.
export function normalizePublicObservation(raw,policy,now){
 if(!clock(now))throw fail('INDEX_CLOCK_INVALID');
 const items=validateBatch(raw,validateIndexPolicy(policy),now);
 if(items.length!==1)throw fail('INDEX_DRAFT_SINGLE_ITEM_REQUIRED');
 const x=items[0];
 return {id:x.id,kind:x.kind,destination:x.destination,policyId:x.p.id,policyFingerprint:x.p.fingerprint,expiresAt:x.expiresAt,body:x.body};
}
export function openPublicIndex(path,policy,{clock:nowFn=Date.now,lookupBadgeEvidence,imagePolicy,fixtureImport=false}={}){
 if(typeof path!=='string'||!isAbsolute(path)||path.includes('\0'))throw fail('INDEX_PATH_INVALID');
 const policies=validateIndexPolicy(policy);
 if(fixtureImport!==false&&(fixtureImport!==true||[...policies.values()].some(p=>!/(?:^|\.)example\.(?:org|com|net)$/.test(p.host))))throw fail('INDEX_FIXTURE_POLICY_INVALID');
 mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const db=new DatabaseSync(path);
 try{db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS public_index_items(id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('venue','session')),destination TEXT NOT NULL,policy_id TEXT NOT NULL,policy_fingerprint TEXT NOT NULL,checked INTEGER NOT NULL,expires_at INTEGER NOT NULL,parent TEXT REFERENCES public_index_items(id) ON DELETE CASCADE,body TEXT NOT NULL); CREATE INDEX IF NOT EXISTS public_index_destination ON public_index_items(destination,kind,expires_at); CREATE TABLE IF NOT EXISTS public_index_drafts(id TEXT PRIMARY KEY,editor TEXT NOT NULL,created INTEGER NOT NULL,expires_at INTEGER NOT NULL,policy_id TEXT NOT NULL,policy_fingerprint TEXT NOT NULL,parent TEXT REFERENCES public_index_items(id) ON DELETE CASCADE,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS public_recommendation_drafts(draft_id TEXT PRIMARY KEY REFERENCES public_index_drafts(id) ON DELETE CASCADE); CREATE TABLE IF NOT EXISTS public_identity_groups(id TEXT PRIMARY KEY,kind TEXT NOT NULL); CREATE TABLE IF NOT EXISTS public_identity_members(item_id TEXT PRIMARY KEY REFERENCES public_index_items(id) ON DELETE CASCADE,group_id TEXT NOT NULL REFERENCES public_identity_groups(id) ON DELETE CASCADE,snapshot TEXT NOT NULL); CREATE INDEX IF NOT EXISTS public_identity_group_members ON public_identity_members(group_id); CREATE TABLE IF NOT EXISTS public_identity_requests(id TEXT PRIMARY KEY,left_id TEXT NOT NULL REFERENCES public_index_items(id) ON DELETE CASCADE,right_id TEXT NOT NULL REFERENCES public_index_items(id) ON DELETE CASCADE,left_snapshot TEXT NOT NULL,right_snapshot TEXT NOT NULL,editor TEXT NOT NULL,basis TEXT NOT NULL,expires_at INTEGER NOT NULL); CREATE TRIGGER IF NOT EXISTS public_identity_invalidate_delete BEFORE DELETE ON public_index_items BEGIN DELETE FROM public_identity_groups WHERE id IN (SELECT group_id FROM public_identity_members WHERE item_id=OLD.id); END; CREATE TRIGGER IF NOT EXISTS public_identity_invalidate_update BEFORE UPDATE ON public_index_items WHEN OLD.body<>NEW.body OR OLD.policy_fingerprint<>NEW.policy_fingerprint BEGIN DELETE FROM public_identity_groups WHERE id IN (SELECT group_id FROM public_identity_members WHERE item_id=OLD.id); END; CREATE TABLE IF NOT EXISTS public_index_badges(id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES public_index_items(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('verified','team_visited','editorial_choice')),snapshot TEXT NOT NULL,editor TEXT NOT NULL,evidence_ref TEXT NOT NULL,evidence_fingerprint TEXT NOT NULL,scope TEXT NOT NULL,reason TEXT NOT NULL,evidence_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','approved')),approver TEXT,UNIQUE(item_id,kind)); CREATE TRIGGER IF NOT EXISTS public_badge_invalidate_update BEFORE UPDATE ON public_index_items WHEN OLD.body<>NEW.body OR OLD.policy_fingerprint<>NEW.policy_fingerprint OR OLD.expires_at<>NEW.expires_at BEGIN DELETE FROM public_index_badges WHERE item_id=OLD.id; END; CREATE TABLE IF NOT EXISTS public_exclusion_requests(id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES public_index_items(id) ON DELETE CASCADE,snapshot TEXT NOT NULL,editor TEXT NOT NULL,reason TEXT NOT NULL,until_at INTEGER NOT NULL,request_expires INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS public_exclusions(id TEXT PRIMARY KEY,reason TEXT NOT NULL,until_at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS public_exclusion_members(exclusion_id TEXT NOT NULL REFERENCES public_exclusions(id) ON DELETE CASCADE,item_id TEXT NOT NULL REFERENCES public_index_items(id) ON DELETE CASCADE,expires_at INTEGER NOT NULL,PRIMARY KEY(exclusion_id,item_id)); CREATE INDEX IF NOT EXISTS public_exclusion_item ON public_exclusion_members(item_id); CREATE TABLE IF NOT EXISTS public_badge_evidence(id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES public_index_items(id) ON DELETE CASCADE,snapshot TEXT NOT NULL,kind TEXT NOT NULL,scope TEXT NOT NULL,occurred_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,basis TEXT NOT NULL,dossier_ref TEXT NOT NULL,editor TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','confirmed')),approver TEXT); CREATE INDEX IF NOT EXISTS public_badge_evidence_item ON public_badge_evidence(item_id); CREATE TRIGGER IF NOT EXISTS public_evidence_invalidate_update BEFORE UPDATE ON public_index_items WHEN OLD.body<>NEW.body OR OLD.policy_fingerprint<>NEW.policy_fingerprint OR OLD.expires_at<>NEW.expires_at BEGIN DELETE FROM public_badge_evidence WHERE item_id=OLD.id; END; CREATE TABLE IF NOT EXISTS public_index_review_audit(seq INTEGER PRIMARY KEY,draft_id TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,reason TEXT NOT NULL,at INTEGER NOT NULL);")}catch(e){db.close();throw e}
 let placeIdentity;
 try{placeIdentity=createPublicPlaceIdentityRegistry(db,policies)}catch(e){db.close();throw e}
 // Restore origin for pre-upgrade pending handoffs from the existing audit.
 try{db.exec("INSERT OR IGNORE INTO public_recommendation_drafts(draft_id) SELECT d.id FROM public_index_drafts d JOIN public_index_review_audit a ON a.draft_id=d.id WHERE a.action='staged' AND a.reason='recommendation_review_pending'")}catch(e){db.close();throw e}
 function current(){
  const n=nowFn();
  if(!clock(n)){
   throw fail('INDEX_CLOCK_INVALID');
  }
  return n;
 }
 // A short, bounded wait with jitter reduces starvation under competing
 // connections. Retry lock acquisition only: never replay a write callback.
 const sleeper=new Int32Array(new SharedArrayBuffer(4));
 function transaction(fn){
  db.exec('PRAGMA busy_timeout=150');
  const deadline=performance.now()+10000;
  for(;;){
   try{db.exec('BEGIN IMMEDIATE');break}catch(e){
    const busy=Number.isInteger(e.errcode)&&[5,6].includes(e.errcode&255)||e.code==='SQLITE_BUSY'||e.code==='SQLITE_LOCKED'||e.code==='ERR_SQLITE_ERROR'&&/database is (?:locked|busy)/i.test(e.message);
    if(!busy)throw e;
    const remaining=deadline-performance.now();
    if(remaining<=0)throw fail('INDEX_BUSY');
    Atomics.wait(sleeper,0,0,Math.min(remaining,randomInt(10,50)));
   }
  }
  try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}
 }
 // Index expiry and foreign-key cascades; rights checks remain live.
 try{db.exec("CREATE INDEX IF NOT EXISTS public_index_expiry ON public_index_items(expires_at); CREATE INDEX IF NOT EXISTS public_index_policy ON public_index_items(policy_id,policy_fingerprint); CREATE INDEX IF NOT EXISTS public_index_parent ON public_index_items(parent); CREATE INDEX IF NOT EXISTS public_drafts_expiry ON public_index_drafts(expires_at); CREATE INDEX IF NOT EXISTS public_drafts_policy ON public_index_drafts(policy_id,policy_fingerprint); CREATE INDEX IF NOT EXISTS public_drafts_parent ON public_index_drafts(parent); CREATE INDEX IF NOT EXISTS public_review_audit_at ON public_index_review_audit(at);")}catch(e){db.close();throw e}
 function purge(now){
  placeIdentity.pruneRights(now);
  // Any policy change (including shortened rights), removal or expiry
  // invalidates observations until deliberately re-imported.
  let removed=Number(db.prepare('DELETE FROM public_index_items WHERE expires_at<=?').run(now).changes);
  for(const table of ['public_index_items','public_index_drafts']){
   if(table==='public_index_drafts')db.prepare('DELETE FROM public_index_drafts WHERE expires_at<=?').run(now);
   const drop=db.prepare('DELETE FROM '+table+' WHERE policy_id=? AND policy_fingerprint=?');
   for(const r of db.prepare('SELECT DISTINCT policy_id,policy_fingerprint FROM '+table).all()){
    const p=policies.get(r.policy_id);
    if(!p||p.fingerprint!==r.policy_fingerprint||p.until<=now){
     const changes=Number(drop.run(r.policy_id,r.policy_fingerprint).changes);
     if(table==='public_index_items')removed+=changes;
    }
   }
  }
  db.prepare('DELETE FROM public_identity_requests WHERE expires_at<=?').run(now);
  // A linked session cannot outlive the reviewed link between its venues.
  for(const g of db.prepare("SELECT id FROM public_identity_groups WHERE kind='session'").all()){
   const members=groupRows(g.id);
   if(members.length<2||members.some(r=>!compatible(members[0],r)))db.prepare('DELETE FROM public_identity_groups WHERE id=?').run(g.id);
  }
  db.prepare('DELETE FROM public_exclusion_requests WHERE request_expires<=? OR until_at<=?').run(now,now);
  db.prepare('DELETE FROM public_exclusion_members WHERE expires_at<=?').run(now);
  db.prepare('DELETE FROM public_exclusions WHERE until_at<=? OR NOT EXISTS(SELECT 1 FROM public_exclusion_members m WHERE m.exclusion_id=public_exclusions.id)').run(now);
  db.prepare('DELETE FROM public_badge_evidence WHERE expires_at<=?').run(now);
  db.prepare('DELETE FROM public_index_badges WHERE expires_at<=?').run(now);
  db.prepare('DELETE FROM public_index_review_audit WHERE at<=?').run(now-30*DAY);
  placeIdentity.backfill();
  placeIdentity.backfillReviewed();
  return removed; // cascaded deletions and draft removals not counted here
 }
 const itemStatement=db.prepare('SELECT * FROM public_index_items WHERE id=?');
 const itemRow=id=>itemStatement.get(id);
 const snapshot=r=>hash([r.id,r.body,r.policy_fingerprint,r.expires_at]);
 const groupStatement=db.prepare('SELECT group_id FROM public_identity_members WHERE item_id=?');
 const groupOf=id=>groupStatement.get(id)?.group_id??null;
 const groupRows=id=>db.prepare('SELECT i.* FROM public_index_items i JOIN public_identity_members m ON i.id=m.item_id WHERE m.group_id=? ORDER BY i.id').all(id);
 const linkSnapshot=r=>hash([snapshot(r),groupOf(r.id),...(groupOf(r.id)?groupRows(groupOf(r.id)).map(snapshot):[])]);
 const publicId=x=>typeof x==='string'&&/^(venue|session):[a-f0-9]{64}$/.test(x);
 function compatible(a,b){
  if(!a||!b||a.kind!==b.kind||a.destination!==b.destination)return false;
  const x=JSON.parse(a.body),y=JSON.parse(b.body);
  if(a.kind==='venue')return norm(x.city)===norm(y.city)&&norm(x.country)===norm(y.country);
  return x.date===y.date&&x.zone===y.zone&&x.start===y.start&&x.end===y.end&&
   (a.parent===b.parent||!!groupOf(a.parent)&&groupOf(a.parent)===groupOf(b.parent));
 }
 function linkPlan(left,right){
  if(!left||!right||!compatible(left,right))throw fail('INDEX_IDENTITY_LINK_CONFLICT');
  const a=groupOf(left.id),b=groupOf(right.id);
  if(a&&a===b)throw fail('INDEX_IDENTITY_ALREADY_LINKED');
  if(a&&b)throw fail('INDEX_IDENTITY_GROUP_MERGE_REVIEW_REQUIRED');
  const members=[...(a?groupRows(a):[left]),...(b?groupRows(b):[right])];
  // One observation per source host per group: same-brand branches cannot
  // be collapsed by a matching label, including via transitive links.
  const hosts=new Set();
  for(const r of members){
   const host=policies.get(r.policy_id)?.host;
   if(!host||hosts.has(host)||!compatible(left,r))throw fail('INDEX_IDENTITY_LINK_CONFLICT');
   hosts.add(host);
  }
  return {group:a??b,members};
 }
 const exclusionReasons=['temporary_closure','permanent_closure_reported','safety_review','misleading_information','documented_quality_issue','identity_uncertain'];
 const exclusionStatement=db.prepare('SELECT m.exclusion_id FROM public_exclusion_members m JOIN public_exclusions e ON e.id=m.exclusion_id WHERE m.item_id=? AND m.expires_at>? AND e.until_at>?');
 function exclusionIds(itemId,now){return exclusionStatement.all(itemId,now,now).map(r=>r.exclusion_id)}
 function excluded(item,now){
  return exclusionIds(item.id,now).length>0||!!item.parent&&exclusionIds(item.parent,now).length>0;
 }
 function exclusionMembers(item){
  return groupOf(item.id)?groupRows(groupOf(item.id)):[item];
 }
 // A subsequently reviewed same-entity link carries still-live restrictions.
 // Retain member restrictions on unlink/update, never retain a deleted source
 // identity or extend a restriction beyond the licensed observation.
 function propagateExclusions(members,now){
  const ids=new Set(members.flatMap(m=>exclusionIds(m.id,now)));
  for(const id of ids){
   const e=db.prepare('SELECT until_at FROM public_exclusions WHERE id=?').get(id);
   for(const m of members)db.prepare('INSERT OR IGNORE INTO public_exclusion_members(exclusion_id,item_id,expires_at) VALUES(?,?,?)').run(id,m.id,Math.min(e.until_at,m.expires_at));
  }
 }
 const badgeKinds=['verified','team_visited','editorial_choice'];
 const badgeScopes={verified:['identity','location','session_schedule'],team_visited:['completed_visit'],editorial_choice:['quality','distinctiveness','family_experience','accessibility']};
 const badgeReasons={verified:['source_checked'],team_visited:['documented_team_visit'],editorial_choice:['quality','distinctiveness','family_experience','accessibility']};
 const badgeLabel={verified:'تم التحقق',team_visited:'جرّبه فريق رِحلة',editorial_choice:'اختيار رِحلة'};
 // Evidence is supplied by a trusted, independent internal registry. No
 // caller-provided evidence object, booking receipt or model assertion.
 function badgeEvidence(item,kind,ref,now){
  const row=db.prepare('SELECT * FROM public_badge_evidence WHERE id=?').get(ref);
  if(row&&(row.status!=='confirmed'||row.expires_at<=now||row.snapshot!==snapshot(item)))throw fail('INDEX_BADGE_EVIDENCE_INVALID');
  // The external injection remains available for isolated legacy fixtures.
  // The local registry is used by default and is the only path for its IDs.
  const e=row?{itemId:row.item_id,kind:row.kind,occurredAt:new Date(row.occurred_at).toISOString(),scope:JSON.parse(row.scope),status:row.status}:typeof lookupBadgeEvidence==='function'?lookupBadgeEvidence(ref):null;
  if(!e&&typeof lookupBadgeEvidence!=='function')throw fail('INDEX_BADGE_EVIDENCE_UNAVAILABLE');
  return validateBadgeEvidence(item,kind,e,now);
 }
 function validateBadgeEvidence(item,kind,e,now){
  if(!only(e,['itemId','kind','occurredAt','scope','status'])||e.itemId!==item.id||e.kind!==kind||e.status!=='confirmed'||!Array.isArray(e.scope)||!e.scope.length||e.scope.length>4||new Set(e.scope).size!==e.scope.length||e.scope.some(x=>!badgeScopes[kind].includes(x)))throw fail('INDEX_BADGE_EVIDENCE_INVALID');
  if(kind==='verified'&&(!e.scope.includes('identity')||item.kind==='venue'&&e.scope.includes('session_schedule')))throw fail('INDEX_BADGE_EVIDENCE_INVALID');
  const at=stamp(e.occurredAt);
  if(at===null||at>now)throw fail('INDEX_BADGE_EVIDENCE_INVALID');
  if(kind==='team_visited'&&item.kind==='session'){
   const b=JSON.parse(item.body);
   const f=new Intl.DateTimeFormat('en-GB',{timeZone:b.zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at));
   const v=Object.fromEntries(f.map(x=>[x.type,x.value]));
   if(v.year+'-'+v.month+'-'+v.day!==b.date||v.hour+':'+v.minute<b.end)throw fail('INDEX_BADGE_EVIDENCE_INVALID');
  }
  const scope=[...e.scope].sort(),expires=Math.min(item.expires_at,at+(kind==='verified'?30:90)*DAY);
  if(expires<=now)throw fail('INDEX_BADGE_EVIDENCE_EXPIRED');
  return {scope,at,expires,fingerprint:hash([item.id,kind,at,scope])};
 }
 function activeBadge(row,item,now){
  if(!row||row.status!=='approved'||row.expires_at<=now||row.snapshot!==snapshot(item))return false;
  try{return badgeEvidence(item,row.kind,row.evidence_ref,now).fingerprint===row.evidence_fingerprint}catch{return false}
 }
 const verifiedStatement=db.prepare("SELECT * FROM public_index_badges WHERE item_id=? AND kind='verified'");
 function verifiedBadge(item,now){return activeBadge(verifiedStatement.get(item.id),item,now)}
 function publicBadges(itemId,now){
  const item=itemRow(itemId);
  if(!item)return [];
  const rows=db.prepare("SELECT * FROM public_index_badges WHERE item_id=? AND status='approved' ORDER BY kind").all(itemId);
  return rows.filter(r=>activeBadge(r,item,now)&&(r.kind!=='editorial_choice'||verifiedBadge(item,now))).map(r=>({
   kind:r.kind,label:badgeLabel[r.kind],evidenceDate:new Date(r.evidence_at).toISOString().slice(0,10),scope:JSON.parse(r.scope),validUntil:new Date(r.expires_at).toISOString(),
   meaning:r.kind==='verified'?'تدقيق حقول محددة، وليس زيارة أو ضمان توفر':r.kind==='team_visited'?'زيارة فعلية موثقة في تاريخها، وليست ضمانًا للتوفر الحالي':'توصية تحريرية مستقلة، وليست تقييم المسافرين أو إثبات زيارة'
  }));
 }
 function writeItems(items){
    const get=db.prepare('SELECT id,kind,destination,checked,body,parent,policy_fingerprint,expires_at FROM public_index_items WHERE id=?');
    const write=db.prepare('INSERT INTO public_index_items VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET checked=excluded.checked,expires_at=excluded.expires_at,body=excluded.body,policy_fingerprint=excluded.policy_fingerprint');
    for(const x of items){
     const old=get.get(x.id);
     if(old&&(old.kind!==x.kind||old.destination!==x.destination||old.parent!==x.parent||old.checked>x.checked))throw fail('INDEX_IDENTITY_OR_TIME_CONFLICT');
     if(old&&x.kind==='venue'){
      const v=JSON.parse(old.body);
      if(norm(v.city)!==norm(x.body.city)||norm(v.country)!==norm(x.body.country))throw fail('INDEX_IDENTITY_OR_TIME_CONFLICT');
     }
     if(x.parent){const v=get.get(x.parent);if(!v||v.kind!=='venue'||v.destination!==x.destination)throw fail('INDEX_VENUE_REFERENCE_REQUIRED')}
     writePreservingApprovedVenueImages(old,x,()=>write.run(x.id,x.kind,x.destination,x.p.id,x.p.fingerprint,x.checked,x.expiresAt,x.parent,JSON.stringify(x.body)));
     if(x.kind==='venue')placeIdentity.observe(x.id,x.destination,x.body,x.p);
    }
    if(Number(db.prepare('SELECT COUNT(*) AS n FROM public_index_items').get().n)>MAX_ROWS)throw fail('INDEX_CAPACITY');

 }
 const audit=(draftId,actor,action,reason,at)=>db.prepare('INSERT INTO public_index_review_audit(draft_id,actor,action,reason,at) VALUES(?,?,?,?,?)').run(draftId,actor,action,reason,at);
 const partnerSnapshot=item=>hash([linkSnapshot(item),item.parent?linkSnapshot(itemRow(item.parent)):null]);
 let partnerCatalog;
 try{
  partnerCatalog=createLibraryPartnerMatches({db,transaction,current,purge,itemRow,snapshot:partnerSnapshot,excluded,audit,role:libraryRole});
 }catch(e){db.close();throw e}
 function single(raw,now){
  const items=validateBatch(raw,policies,now);
  if(items.length!==1)throw fail('INDEX_DRAFT_SINGLE_ITEM_REQUIRED');
  return items[0];
 }
 function matches(item){
  const rows=db.prepare('SELECT id,kind,body FROM public_index_items WHERE destination=? AND kind=?').all(item.destination,item.kind);
  return rows.filter(r=>{
   const v=JSON.parse(r.body),b=item.body;
   if(r.id===item.id)return true;
   if(item.kind==='session')return v.venueId===b.venueId&&v.date===b.date&&v.zone===b.zone&&v.start===b.start&&v.end===b.end&&norm(v.name)===norm(b.name);
   return norm(v.city)===norm(b.city)&&norm(v.country)===norm(b.country)&&[v.name,...v.aliases].some(n=>[b.name,...b.aliases].some(m=>norm(n)===norm(m)));
  }).slice(0,20).map(r=>({id:r.id,name:JSON.parse(r.body).name,match:r.id===item.id?'same_source_identity':'possible_match_requires_review'}));
 }
 function unchangedModelVenue(old,x,now){
  const b=JSON.parse(old.body);
  return old.destination===x.destination&&b.sourceUrl===x.body.sourceUrl&&
   norm(b.name)===norm(x.body.name)&&norm(b.city)===norm(x.body.city)&&norm(b.country)===norm(x.body.country)&&
   JSON.stringify(b.aliases.map(a=>norm(a)).sort())===JSON.stringify(x.body.aliases.map(a=>norm(a)).sort())&&!excluded(old,now);
 }
 // Snapshot dependencies include open reviews, not only approvals. A
 // partner mapping for a child session also binds the venue's snapshot.
 // Check before the write in the same transaction; never rebind decisions.
 function hasPartnerSnapshotReview(itemId,now){
  const matches=db.prepare("SELECT m.item_id,m.snapshot FROM public_partner_matches m JOIN public_index_items i ON i.id=m.item_id WHERE (m.item_id=? OR i.parent=?) AND m.expires_at>?").all(itemId,itemId,now);
  return matches.some(r=>r.snapshot===partnerSnapshot(itemRow(r.item_id)));
 }
 function hasSnapshotReview(old,now){
  const id=old.id,snap=snapshot(old),link=linkSnapshot(old);
  if(groupOf(id))return true;
  const pendingLink=db.prepare('SELECT 1 FROM public_identity_requests WHERE (left_id=? AND left_snapshot=?) OR (right_id=? AND right_snapshot=?)').get(id,link,id,link);
  const pendingExclusion=db.prepare('SELECT 1 FROM public_exclusion_requests WHERE item_id=? AND snapshot=?').get(id,link);
  const badgeOrEvidence=db.prepare('SELECT 1 FROM public_index_badges WHERE item_id=? AND snapshot=? UNION ALL SELECT 1 FROM public_badge_evidence WHERE item_id=? AND snapshot=? LIMIT 1').get(id,snap,id,snap);
  const pendingImage=db.prepare("SELECT 1 FROM public_images WHERE item_id=? AND snapshot=? AND status='pending' AND expires_at>?").get(id,snap,now);
  return !!(pendingLink||pendingExclusion||badgeOrEvidence||pendingImage)||hasPartnerSnapshotReview(id,now);
 }
 function refreshModelVenue(old,x,now){
  if(!unchangedModelVenue(old,x,now))return 'reviewRequired';
  if(x.checked<=old.checked)return 'unchanged';
  if(hasSnapshotReview(old,now))return 'reviewRequired';
  // A catalog opened without image grants cannot tell whether existing image
  // approvals may be carried forward. Do not destroy them on refresh.
  if(imagePolicy===undefined&&db.prepare("SELECT 1 FROM public_images WHERE item_id=? AND status='approved' AND expires_at>?").get(old.id,now))return 'reviewRequired';
  // Keep the previously stored values (even case/alias ordering). The trusted
  // observation supplies only its newer time; writeItems already bounds
  // expiry by policy and preserves eligible images without extending rights.
  writeItems([{...x,body:{...JSON.parse(old.body),checkedAt:x.body.checkedAt}}]);
  return 'refreshed';
 }
 function ingestModelVenue(venue,now,labels){
  let x;
  try{[x]=validateBatch({version:1,venues:[venue],sessions:[]},policies,now)}
  catch{return 'rejected'}
  const old=itemRow(x.id);
  if(old)return refreshModelVenue(old,x,now);
  const keys=modelVenueLabelKeys(x.body);
  // Same labels/locality across source keys can be distinct branches.
  // Do not overwrite a reviewed/excluded entity or create a shadow copy.
  if(keys.some(k=>labels.has(k)))return 'reviewRequired';
  writeItems([x]);
  for(const k of keys)labels.add(k);
  return 'inserted';
 }
 // Compare only fields actually licensed and stored. A timing discrepancy
 // between separate session identities is a review lead, not proof of error.
 function draftConflicts(x){
  const old=itemRow(x.id),findings=[],snapshots=[];
  if(old){
   const b=JSON.parse(old.body),changed=[];
   if(old.kind!==x.kind||old.destination!==x.destination||old.parent!==x.parent||x.kind==='venue'&&(norm(b.city)!==norm(x.body.city)||norm(b.country)!==norm(x.body.country)))findings.push({code:'SOURCE_IDENTITY_CONFLICT',blocking:true,itemId:old.id});
   if(old.checked>x.checked)findings.push({code:'OLDER_OBSERVATION',blocking:true,itemId:old.id});
   if(norm(b.name)!==norm(x.body.name))changed.push('name');
   if(b.sourceUrl!==x.body.sourceUrl)changed.push('sourceUrl');
   if(x.kind==='venue'&&JSON.stringify((b.aliases??[]).map(norm).sort())!==JSON.stringify(x.body.aliases.map(norm).sort()))changed.push('aliases');
   if(changed.length)findings.push({code:old.checked===x.checked?'SAME_TIME_CONTRADICTION':'SOURCE_FIELDS_CHANGED',blocking:old.checked===x.checked,itemId:old.id,fields:changed,previous:Object.fromEntries(changed.map(k=>[k,b[k]])),proposed:Object.fromEntries(changed.map(k=>[k,x.body[k]]))});
   snapshots.push(snapshot(old));
  }
  if(x.kind==='session'){
   const parentIdentity=groupOf(x.parent)??x.parent;
   for(const r of db.prepare("SELECT * FROM public_index_items WHERE destination=? AND kind='session' ORDER BY id").all(x.destination)){
    if(r.id===x.id||(groupOf(r.parent)??r.parent)!==parentIdentity)continue;
    const b=JSON.parse(r.body),v=x.body;
    if(b.date!==v.date||norm(b.name)!==norm(v.name))continue;
    if(b.zone===v.zone&&b.start===v.start&&b.end===v.end)continue;
    if(b.zone===v.zone&&!(b.start<v.end&&v.start<b.end))continue;
    findings.push({code:'SESSION_TIMING_REVIEW',blocking:false,itemId:r.id,identityConfirmed:false,previous:{date:b.date,zone:b.zone,start:b.start,end:b.end},proposed:{date:v.date,zone:v.zone,start:v.start,end:v.end}});
    snapshots.push(snapshot(r));
   }
  }
  // All compared rows are bound to the acknowledgment, even if the
  // displayed list is truncated. Do not approve an unseen truncated set.
  const total=findings.length;
  return {findings:findings.slice(0,20),total,truncated:total>20,blocking:findings.some(f=>f.blocking)||total>20,reviewToken:total?hash([x.id,x.body,x.p.fingerprint,snapshots,findings]):null};
 }
 function checkRecommendationWrite(x,now){
  const existing=itemRow(x.id),parent=x.parent?itemRow(x.parent):null;
  if(existing&&excluded(existing,now)||parent&&excluded(parent,now))throw fail('INDEX_RECOMMENDATION_EXCLUDED');
  if(x.kind==='session'){
   const b=x.body,f=new Intl.DateTimeFormat('en-GB',{timeZone:b.zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(now)),v=Object.fromEntries(f.map(p=>[p.type,p.value]));
   const today=v.year+'-'+v.month+'-'+v.day;
   if(b.date<today||b.date===today&&b.end<=v.hour+':'+v.minute)throw fail('INDEX_RECOMMENDATION_SESSION_EXPIRED');
  }
 }
 function stageInside(principal,raw,item,origin,now,pending){
    if(item.parent){const v=db.prepare("SELECT destination FROM public_index_items WHERE id=? AND kind='venue'").get(item.parent);if(!v||v.destination!==item.destination)throw fail('INDEX_VENUE_REFERENCE_REQUIRED')}
    if(origin==='recommendation'){
     checkRecommendationWrite(item,now);
     const existing=db.prepare('SELECT checked,body,destination,kind FROM public_index_items WHERE id=?').get(item.id);
     if(existing&&(existing.kind!==item.kind||existing.destination!==item.destination))throw fail('INDEX_IDENTITY_OR_TIME_CONFLICT');
     if(existing&&existing.checked>=item.checked&&!draftConflicts(item).blocking)return {status:'already_indexed',published:false,itemId:item.id};
    }
    // Both paths share the pending identity lock. No other editor's
    // draft body or identifier is returned.
    if(pending.has(item.id))return {status:'already_pending',published:false,itemId:item.id};
    if(Number(db.prepare('SELECT COUNT(*) AS n FROM public_index_drafts').get().n)>=MAX_DRAFTS)throw fail('INDEX_DRAFT_CAPACITY');
    const id=randomUUID(),expires=Math.min(item.expiresAt,now+7*DAY);
    db.prepare('INSERT INTO public_index_drafts VALUES(?,?,?,?,?,?,?,?)').run(id,principal.id,now,expires,item.p.id,item.p.fingerprint,item.parent,JSON.stringify(raw));
    if(origin==='recommendation')db.prepare('INSERT INTO public_recommendation_drafts(draft_id) VALUES(?)').run(id);
    pending.add(item.id);
    audit(id,principal.id,'staged',origin==='recommendation'?'recommendation_review_pending':'source_review_pending',now);
    return {id,status:'pending',kind:item.kind,matches:matches(item),conflicts:draftConflicts(item),published:false,...(origin==='recommendation'?{intent:db.prepare('SELECT 1 FROM public_index_items WHERE id=?').get(item.id)?'update_existing':'new_item'}:{})};
 }
 function pendingIdentities(now){
  return new Set(db.prepare('SELECT body FROM public_index_drafts').all().map(d=>single(JSON.parse(d.body),now).id));
 }
 function stage(principal,raw,origin){
  if(!libraryRole(principal,'library_editor'))throw fail('INDEX_REVIEW_FORBIDDEN');
  return transaction(()=>{const now=current();purge(now);const item=single(raw,now);return stageInside(principal,raw,item,origin,now,pendingIdentities(now))});
 }
 let images;
 try{images=createPublicImages({db,policy:imagePolicy,current,transaction,purge,itemRow,snapshot,excluded,audit})}catch(e){db.close();throw e}
 const {coverageInTransaction,writePreservingApprovedVenueImages,displayForItemsInTransaction,reusableForItemsInTransaction,describeForItemsInTransaction,exactPayloadForItemsInTransaction,...imageOperations}=images;
 function venueCandidateIds(request){
  const directory=mediaVenueDirectory(db.prepare("SELECT body FROM public_index_items WHERE kind='venue' ORDER BY id").all());
  return mediaCandidates(request,directory,placeIdentity.byObservation);
 }
 return {
  ...partnerCatalog,
  ...imageOperations,
  // Internal display-time matching, not an external lookup or persisted trip
  // association. Read the existing approved images in the same transaction
  // as their exact independent venue identity and current rights.
  displayVenueMedia(requests){
   if(!Array.isArray(requests))throw fail('INDEX_LOOKUP_INVALID');
   if(!requests.length)return [];
   return transaction(()=>{
    const n=current();purge(n);
    const directory=mediaVenueDirectory(db.prepare("SELECT body FROM public_index_items WHERE kind='venue' ORDER BY id").all());
    const candidates=requests.map(request=>mediaCandidates(request,directory,placeIdentity.byObservation));
    const approved=displayForItemsInTransaction(candidates.flat(),n);
    return candidates.map(ids=>{
     const itemId=ids.find(id=>approved.has(id));
     return itemId?{itemId,displayImages:approved.get(itemId)}:null;
    });
   });
  },
  // Internal on-demand read. Identity selection, source rights and byte
  // reuse happen inside the same transaction. No caller-supplied image ID.
  readVenueBinaryMedia(request){
   return transaction(()=>{
    const n=current();purge(n);
    const ids=venueCandidateIds(request);
    return reusableForItemsInTransaction(ids,n);
   });
  },
  describeVenueBinaryMedia(request){
   return transaction(()=>{
    const n=current();purge(n);
    const ids=venueCandidateIds(request);
    return describeForItemsInTransaction(ids,n);
   });
  },
  // Internal only: imageId must come from an issued server descriptor, not the browser.
  readVenueBinaryCandidate(request,imageId){
   return transaction(()=>{
    const n=current();purge(n);
    const ids=venueCandidateIds(request);
    return exactPayloadForItemsInTransaction(ids,n,imageId);
   });
  },
  // Trusted server/operator principals only; no HTTP exposure in this slice.
  stageDraft(principal,raw){return stage(principal,raw,'manual')},
  // Bulk intake creates independent review drafts, never published records.
  // Every row must validate; an invalid row rolls back the entire intake.
  stageBatch(principal,raw){
   if(!libraryRole(principal,'library_editor'))throw fail('INDEX_REVIEW_FORBIDDEN');
   if(!only(raw,['version','venues','sessions'])||!Array.isArray(raw.venues)||!Array.isArray(raw.sessions)||raw.venues.length+raw.sessions.length<1||raw.venues.length+raw.sessions.length>50)throw fail('INDEX_BATCH_INVALID');
   return transaction(()=>{
    const now=current();purge(now);const items=validateBatch(raw,policies,now),pending=pendingIdentities(now);
    const results=items.map((item,i)=>{
     const one=item.kind==='venue'?{version:1,venues:[raw.venues[i]],sessions:[]}:{version:1,venues:[],sessions:[raw.sessions[i-raw.venues.length]]};
     return {itemId:item.id,...stageInside(principal,one,item,'manual',now,pending)};
    });
    return {status:'batch_staged',submitted:items.length,staged:results.filter(r=>r.status==='pending').length,alreadyPending:results.filter(r=>r.status==='already_pending').length,items:results,published:false};
   });
  },
  stageRecommendationDraft(principal,raw){return stage(principal,raw,'recommendation')},
  proposeIdentityLink(principal,{leftId,rightId,basis}={}){
   if(!libraryRole(principal,'library_editor'))throw fail('INDEX_REVIEW_FORBIDDEN');
   if(!publicId(leftId)||!publicId(rightId)||leftId===rightId||!['official_cross_reference','organizer_confirmation','verified_branch_identity'].includes(basis))throw fail('INDEX_IDENTITY_LINK_INVALID');
   const n=current();
   return transaction(()=>{
    purge(n);const left=itemRow(leftId),right=itemRow(rightId);
    linkPlan(left,right);
    if(db.prepare('SELECT 1 FROM public_identity_requests WHERE (left_id=? AND right_id=?) OR (left_id=? AND right_id=?)').get(leftId,rightId,rightId,leftId))throw fail('INDEX_IDENTITY_LINK_PENDING');
    if(Number(db.prepare('SELECT COUNT(*) AS n FROM public_identity_requests').get().n)>=MAX_DRAFTS)throw fail('INDEX_DRAFT_CAPACITY');
    const id=randomUUID(),expires=Math.min(left.expires_at,right.expires_at,n+7*DAY);
    db.prepare('INSERT INTO public_identity_requests VALUES(?,?,?,?,?,?,?,?)').run(id,leftId,rightId,linkSnapshot(left),linkSnapshot(right),principal.id,basis,expires);
    audit(id,principal.id,'identity_link_proposed',basis,n);
    return {id,status:'pending',kind:left.kind,requiresIndependentReview:true};
   });
  },
  listIdentityLinks(principal){
   if(!libraryRole(principal,'library_editor')&&!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   return transaction(()=>{
    purge(current());
    const rows=libraryRole(principal,'library_approver')?db.prepare('SELECT * FROM public_identity_requests ORDER BY expires_at,id LIMIT 200').all():db.prepare('SELECT * FROM public_identity_requests WHERE editor=? ORDER BY expires_at,id LIMIT 200').all(principal.id);
    return rows.map(r=>({id:r.id,editorId:r.editor,basis:r.basis,left:JSON.parse(itemRow(r.left_id).body),right:JSON.parse(itemRow(r.right_id).body),leftMembers:groupRows(groupOf(r.left_id)).map(x=>JSON.parse(x.body)),rightMembers:groupRows(groupOf(r.right_id)).map(x=>JSON.parse(x.body)),status:linkSnapshot(itemRow(r.left_id))===r.left_snapshot&&linkSnapshot(itemRow(r.right_id))===r.right_snapshot?'pending':'stale'}));
   });
  },
  decideIdentityLink(principal,requestId,{decision,confirmSameEntity=false}={}){
   if(!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   if(typeof requestId!=='string'||!['approve','reject'].includes(decision)||typeof confirmSameEntity!=='boolean'||decision==='approve'&&!confirmSameEntity)throw fail('INDEX_IDENTITY_LINK_INVALID');
   const n=current();
   const result=transaction(()=>{
    purge(n);
    const r=db.prepare('SELECT * FROM public_identity_requests WHERE id=?').get(requestId);
    if(!r)return null;
    if(r.editor===principal.id)throw fail('INDEX_SELF_APPROVAL_FORBIDDEN');
    let canonicalId;
    if(decision==='approve'){
     const left=itemRow(r.left_id),right=itemRow(r.right_id);
     if(linkSnapshot(left)!==r.left_snapshot||linkSnapshot(right)!==r.right_snapshot)throw fail('INDEX_IDENTITY_LINK_STALE');
     const plan=linkPlan(left,right);
     canonicalId=plan.group??randomUUID();
     if(!plan.group)db.prepare('INSERT INTO public_identity_groups VALUES(?,?)').run(canonicalId,left.kind);
     for(const member of plan.members)if(!groupOf(member.id))db.prepare('INSERT INTO public_identity_members VALUES(?,?,?)').run(member.id,canonicalId,snapshot(member));
     if(left.kind==='venue')placeIdentity.linkReviewed(canonicalId,plan.members.map(member=>member.id));
     propagateExclusions(plan.members,n);
     audit(canonicalId,principal.id,'identity_group_linked',r.basis,n);
    }
    audit(requestId,principal.id,decision==='approve'?'identity_link_approved':'identity_link_rejected',r.basis,n);
    db.prepare('DELETE FROM public_identity_requests WHERE id=?').run(requestId);
    return {id:requestId,status:decision==='approve'?'approved':'rejected',...(canonicalId?{canonicalId}:{})};
   });
   if(!result){
    throw fail('INDEX_IDENTITY_LINK_UNAVAILABLE');
   }
   return result;
  },
  unlinkIdentity(principal,canonicalId){
   if(!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   if(typeof canonicalId!=='string')throw fail('INDEX_IDENTITY_LINK_INVALID');
   const n=current();
   return transaction(()=>{
    purge(n);
    const legacyIds=placeIdentity.unlinkReviewed(canonicalId);
    const remove=db.prepare('DELETE FROM public_identity_groups WHERE id=?');
    if(legacyIds.length){for(const id of legacyIds)remove.run(id)}
    else if(!remove.run(canonicalId).changes)throw fail('INDEX_IDENTITY_LINK_UNAVAILABLE');
    purge(n);audit(canonicalId,principal.id,'identity_group_unlinked','identity_uncertain',n);
    return {status:'unlinked'};
   });
  },
  proposeExclusion(principal,input){
   if(!libraryRole(principal,'library_editor'))throw fail('INDEX_REVIEW_FORBIDDEN');
   if(!only(input,['itemId','reason','until'])||!publicId(input.itemId)||!exclusionReasons.includes(input.reason))throw fail('INDEX_EXCLUSION_INVALID');
   const n=current(),until=stamp(input.until);
   if(until===null||until<=n||until>n+30*DAY)throw fail('INDEX_EXCLUSION_INVALID');
   return transaction(()=>{
    purge(n);const item=itemRow(input.itemId);
    if(!item)throw fail('INDEX_EXCLUSION_UNAVAILABLE');
    if(db.prepare('SELECT 1 FROM public_exclusion_requests WHERE item_id=?').get(item.id))throw fail('INDEX_EXCLUSION_PENDING');
    if(Number(db.prepare('SELECT COUNT(*) AS n FROM public_exclusion_requests').get().n)>=MAX_DRAFTS)throw fail('INDEX_DRAFT_CAPACITY');
    const id=randomUUID(),expires=Math.min(until,item.expires_at,n+7*DAY);
    db.prepare('INSERT INTO public_exclusion_requests(id,item_id,snapshot,editor,reason,until_at,request_expires) VALUES(?,?,?,?,?,?,?)').run(id,item.id,linkSnapshot(item),principal.id,input.reason,until,expires);
    audit(id,principal.id,'exclusion_proposed',input.reason,n);
    return {id,status:'pending',memberCount:exclusionMembers(item).length,applied:false};
   });
  },
  listExclusions(principal){
   if(!libraryRole(principal,'library_editor')&&!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   const n=current();
   return transaction(()=>{
    purge(n);
    const requests=libraryRole(principal,'library_approver')?db.prepare('SELECT * FROM public_exclusion_requests ORDER BY request_expires,id LIMIT 200').all():db.prepare('SELECT * FROM public_exclusion_requests WHERE editor=? ORDER BY request_expires,id LIMIT 200').all(principal.id);
    const active=db.prepare('SELECT * FROM public_exclusions ORDER BY until_at,id LIMIT 200').all();
    return {requests:requests.map(r=>{const item=itemRow(r.item_id);return {id:r.id,itemId:r.item_id,editorId:r.editor,reason:r.reason,until:new Date(r.until_at).toISOString(),status:linkSnapshot(item)===r.snapshot?'pending':'stale',members:exclusionMembers(item).map(m=>JSON.parse(m.body))}}),
     active:active.map(r=>({id:r.id,reason:r.reason,until:new Date(r.until_at).toISOString(),members:db.prepare('SELECT m.item_id AS itemId,m.expires_at AS expiresAt FROM public_exclusion_members m WHERE m.exclusion_id=? ORDER BY m.item_id').all(r.id)}))};
   });
  },
  decideExclusion(principal,id,input){
   if(!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   if(typeof id!=='string'||!only(input,['decision','confirmScope'])||!['approve','reject'].includes(input.decision)||input.decision==='approve'&&input.confirmScope!==true)throw fail('INDEX_EXCLUSION_INVALID');
   const n=current(),result=transaction(()=>{
    purge(n);const r=db.prepare('SELECT * FROM public_exclusion_requests WHERE id=?').get(id);
    if(!r)return null;
    if(r.editor===principal.id)throw fail('INDEX_SELF_APPROVAL_FORBIDDEN');
    if(input.decision==='approve'){
     const item=itemRow(r.item_id);
     if(linkSnapshot(item)!==r.snapshot)throw fail('INDEX_EXCLUSION_STALE');
     const members=exclusionMembers(item);
     if(Number(db.prepare('SELECT COUNT(*) AS n FROM public_exclusions').get().n)>=MAX_ROWS)throw fail('INDEX_CAPACITY');
     db.prepare('INSERT INTO public_exclusions(id,reason,until_at) VALUES(?,?,?)').run(id,r.reason,r.until_at);
     for(const m of members)db.prepare('INSERT INTO public_exclusion_members(exclusion_id,item_id,expires_at) VALUES(?,?,?)').run(id,m.id,Math.min(r.until_at,m.expires_at));
    }
    audit(id,principal.id,input.decision==='approve'?'exclusion_approved':'exclusion_rejected',r.reason,n);
    db.prepare('DELETE FROM public_exclusion_requests WHERE id=?').run(id);
    return {id,status:input.decision==='approve'?'approved':'rejected',applied:input.decision==='approve',existingBookingsChanged:false};
   });
   if(!result){
    throw fail('INDEX_EXCLUSION_UNAVAILABLE');
   }
   return result;
  },
  revokeExclusion(principal,id){
   if(!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   const n=current();
   return transaction(()=>{
    purge(n);
    if(!db.prepare('DELETE FROM public_exclusions WHERE id=?').run(id).changes)throw fail('INDEX_EXCLUSION_UNAVAILABLE');
    audit(id,principal.id,'exclusion_revoked','reviewed_reinstatement',n);
    return {status:'revoked',existingBookingsChanged:false};
   });
  },
  // For a trusted planner that has resolved an exact licensed identity.
  // Unknown is not an assertion of safety or eligibility.
  sourceOptions(principal){
   if(!libraryRole(principal,'library_editor'))throw fail('INDEX_REVIEW_FORBIDDEN');
   const n=current();
   return {items:[...policies.values()].filter(p=>p.until>n).map(p=>({id:p.id,host:p.host,pathPrefix:p.pathPrefix,expiresAt:new Date(p.until).toISOString()}))};
  },
  badgeEvidenceOptions(principal,input){
   if(!libraryRole(principal,'library_editor'))throw fail('INDEX_REVIEW_FORBIDDEN');
   if(!only(input,['itemId','kind'])||!publicId(input.itemId)||!badgeKinds.includes(input.kind))throw fail('INDEX_BADGE_INPUT_INVALID');
   const n=current();
   return transaction(()=>{
    purge(n);const item=itemRow(input.itemId);
    if(!item)return {items:[]};
    const rows=db.prepare("SELECT * FROM public_badge_evidence WHERE item_id=? AND kind=? AND status='confirmed' ORDER BY occurred_at DESC,id LIMIT 200").all(item.id,input.kind);
    return {items:rows.filter(r=>r.snapshot===snapshot(item)).map(r=>({id:r.id,kind:r.kind,scope:JSON.parse(r.scope),occurredAt:new Date(r.occurred_at).toISOString(),expiresAt:new Date(r.expires_at).toISOString()}))};
   });
  },
  listCatalog(principal,input={}){
   const permitted=['library_editor','library_approver','evidence_editor','evidence_approver','image_editor','image_approver'].some(r=>libraryRole(principal,r));
   if(!permitted)throw fail('INDEX_REVIEW_FORBIDDEN');
   if(!only(input,['query','destination','kind','status','offset','limit'])||input.query!==undefined&&!text(input.query,160)||input.destination!==undefined&&!text(input.destination,200)||input.kind!==undefined&&!['venue','session'].includes(input.kind)||input.status!==undefined&&!['eligible','excluded','verified','unverified'].includes(input.status)||input.offset!==undefined&&(!Number.isInteger(input.offset)||input.offset<0||input.offset>MAX_ROWS)||input.limit!==undefined&&(!Number.isInteger(input.limit)||input.limit<1||input.limit>100))throw fail('INDEX_CATALOG_INPUT_INVALID');
   const n=current(),offset=input.offset??0,limit=input.limit??25;
   return transaction(()=>{
    purge(n);
    const clauses=[],params=[];
    if(input.destination!==undefined){clauses.push('destination=?');params.push(norm(input.destination))}
    if(input.kind!==undefined){clauses.push('kind=?');params.push(input.kind)}
    const rows=db.prepare('SELECT * FROM public_index_items'+(clauses.length?' WHERE '+clauses.join(' AND '):'')+' ORDER BY destination,kind,id').all(...params);
    const found=[];let total=0;
    const query=input.query===undefined?null:norm(input.query);
    for(const r of rows){
     if(input.destination!==undefined&&r.destination!==norm(input.destination)||input.kind!==undefined&&r.kind!==input.kind)continue;
     const b=JSON.parse(r.body);
     if(query!==null&&![b.name,...(b.aliases??[]),b.city??'',b.country??'',r.destination].some(x=>norm(x).includes(query))&&r.id!==input.query&&groupOf(r.id)!==input.query)continue;
     const suppressed=excluded(r,n),verified=verifiedBadge(r,n);
     if(input.status==='eligible'&&suppressed||input.status==='excluded'&&!suppressed||input.status==='verified'&&!verified||input.status==='unverified'&&verified)continue;
     if(total++<offset||found.length>=limit)continue;
     found.push({id:r.id,kind:r.kind,name:b.name,destination:r.destination,canonicalId:groupOf(r.id),sourceUrl:b.sourceUrl,policyId:r.policy_id,checkedAt:b.checkedAt,expiresAt:new Date(r.expires_at).toISOString(),excluded:suppressed,verified,...(r.kind==='venue'?{city:b.city,country:b.country,aliases:b.aliases}:{venueId:b.venueId,date:b.date,zone:b.zone,start:b.start,end:b.end})});
    }
    return {items:found,total,offset,limit,nextOffset:offset+limit<total?offset+limit:null,availabilityConfirmed:false};
   });
  },
  // Internal join against the live index; never accept a queue from HTTP.
  recommendationContext(principal,queue){
   if(!libraryRole(principal,'library_editor')&&!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   if(!Array.isArray(queue)||queue.length>500)throw fail('INDEX_PRIORITY_INPUT_INVALID');
   const n=current();
   return transaction(()=>{
    purge(n);
    const rows=db.prepare('SELECT * FROM public_index_items ORDER BY id').all(),byId=new Map(rows.map(r=>[r.id,r]));
    const pending=new Set(db.prepare('SELECT body FROM public_index_drafts').all().map(r=>single(JSON.parse(r.body),n).id));
    const counts=new Map(),identities=new Map(),nameIndex=new Map();
    function names(kind,destination,b,parent){
     if(kind==='session')return [JSON.stringify([kind,destination,parent,b.date,b.zone,b.start,b.end,norm(b.name)])];
     return [...new Set([b.name,...b.aliases].map(x=>JSON.stringify([kind,destination,norm(b.city),norm(b.country),norm(x)])))];
    }
    for(const r of rows){
     const b=JSON.parse(r.body),canonicalId=groupOf(r.id),suppressed=excluded(r,n);
     const identity=canonicalId??r.id;
     if(!suppressed){const k=JSON.stringify([r.destination,r.kind]);let set=counts.get(k);if(!set){set=new Set();counts.set(k,set)}set.add(identity)}
     identities.set(r.id,{canonicalId,suppressed});
     for(const k of names(r.kind,r.destination,b,r.parent?(groupOf(r.parent)??r.parent):null)){
      let a=nameIndex.get(k);if(!a){a=[];nameIndex.set(k,a)}a.push(r.id);
     }
    }
    const contexts=[];
    for(const q of queue){
     const b=q.observation;
     if(!b||!publicId(b.id))throw fail('INDEX_PRIORITY_INPUT_INVALID');
     const common={policyId:b.policyId,sourceKey:b.sourceKey,destination:b.destination,name:b.name,sourceUrl:b.sourceUrl,checkedAt:b.checkedAt};
     const raw=b.kind==='venue'?{version:1,venues:[{...common,aliases:b.aliases,city:b.city,country:b.country}],sessions:[]}:{version:1,venues:[],sessions:[{...common,venueId:b.venueId,date:b.date,zone:b.zone,start:b.start,end:b.end}]};
     let x;
     try{x=single(raw,n)}catch(e){
      if(['INDEX_STORAGE_NOT_AUTHORIZED','INDEX_OBSERVATION_EXPIRED'].includes(e.code)){
       continue;
      }
      throw e;
     }
     if(x.id!==b.id)throw fail('INDEX_PRIORITY_INPUT_INVALID');
     const r=byId.get(x.id),parent=x.parent?byId.get(x.parent):null,info=identities.get(x.id);
     const parentUnavailable=!!x.parent&&(!parent||parent.kind!=='venue'||parent.destination!==x.destination);
     const suppressed=!!info?.suppressed||!!(parent&&identities.get(parent.id)?.suppressed);
     const sameSourceConflict=!!r&&(r.kind!==x.kind||r.destination!==x.destination||x.kind==='venue'&&(norm(JSON.parse(r.body).city)!==norm(b.city)||norm(JSON.parse(r.body).country)!==norm(b.country)));
     const potential=new Set();
     for(const k of names(x.kind,x.destination,x.body,x.parent?(groupOf(x.parent)??x.parent):null))for(const id of nameIndex.get(k)??[]){
      if(id!==x.id&&(info?.canonicalId===null||!info?.canonicalId||identities.get(id)?.canonicalId!==info.canonicalId))potential.add(id);
     }
     let pastSession=false;
     if(x.kind==='session'){
      const parts=new Intl.DateTimeFormat('en-GB',{timeZone:b.zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(n));
      const v=Object.fromEntries(parts.map(p=>[p.type,p.value])),today=v.year+'-'+v.month+'-'+v.day;
      pastSession=b.date<today||b.date===today&&b.end<=v.hour+':'+v.minute;
     }
     contexts.push({id:x.id,canonicalId:info?.canonicalId??null,indexed:!!r,checkedAt:r?new Date(r.checked).toISOString():null,expiresAt:r?new Date(r.expires_at).toISOString():null,verified:r?verifiedBadge(r,n):false,pending:pending.has(x.id),excluded:suppressed,parentUnavailable,sameSourceConflict,pastSession,possibleMatchIds:[...potential].sort().slice(0,5),possibleMatchCount:potential.size,inventoryCount:counts.get(JSON.stringify([x.destination,x.kind]))?.size??0,sourcePermissionEnding:x.p.until-n<=7*DAY,observationExpiry:new Date(x.expiresAt).toISOString()});
    }
    return {now:n,contexts};
   });
  },
  qualityReport(principal){
   if(!libraryRole(principal,'library_editor')&&!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   const now=current();
   return transaction(()=>{
    purge(now);
    const coverage=coverageInTransaction(now);
    const rows=db.prepare('SELECT * FROM public_index_items ORDER BY id').all();
    const items=rows.map(r=>{
     const b=JSON.parse(r.body);
     return {id:r.id,kind:r.kind,destination:r.destination,name:b.name,aliases:b.aliases??[],city:b.city,country:b.country,
      parentIdentity:r.parent?(groupOf(r.parent)??r.parent):null,date:b.date,zone:b.zone,start:b.start,end:b.end,
      canonicalId:groupOf(r.id),policyId:r.policy_id,expiresAt:r.expires_at,verified:verifiedBadge(r,now),excluded:excluded(r,now),imageCovered:coverage.displayableIds.has(r.id)};
    });
    const count=sql=>Number(db.prepare(sql).get().n);
    const workflow={pendingDrafts:count('SELECT COUNT(*) AS n FROM public_index_drafts'),pendingIdentityLinks:count('SELECT COUNT(*) AS n FROM public_identity_requests'),pendingExclusions:count('SELECT COUNT(*) AS n FROM public_exclusion_requests'),pendingEvidence:count("SELECT COUNT(*) AS n FROM public_badge_evidence WHERE status='pending'"),pendingBadges:count("SELECT COUNT(*) AS n FROM public_index_badges WHERE status='pending'")};
    const rejectionReasons=db.prepare("SELECT reason,COUNT(*) AS count FROM public_index_review_audit WHERE action='rejected' GROUP BY reason ORDER BY count DESC,reason").all().map(r=>({reason:r.reason,count:r.count}));
    // Only aggregate workflow counts and licensed public metadata leave the
    // index, not evidence references, staff IDs, image URLs or private trips.
    return diagnoseLibrary({now,items,policies:[...policies.values()].filter(p=>p.until>now).map(p=>({id:p.id,host:p.host,until:p.until})),imageCoverage:coverage.configured,workflow,rejectionReasons});
   });
  },
  recommendationEligibility(itemId){
   if(!publicId(itemId))throw fail('INDEX_EXCLUSION_INVALID');
   const n=current();
   return transaction(()=>{purge(n);const item=itemRow(itemId);return {status:!item?'unknown':excluded(item,n)?'excluded':'not_excluded',availabilityConfirmed:false}});
  },
  // Internal attestation registry; never store documents, booking receipts,
  // traveler IDs, images or private trip details in the public index.
  submitEvidence(principal,input){
   if(!libraryRole(principal,'evidence_editor'))throw fail('INDEX_EVIDENCE_FORBIDDEN');
   const bases={verified:['official_source_checked','organizer_confirmed'],team_visited:['team_visit_documentation'],editorial_choice:['editorial_assessment']};
   if(!only(input,['itemId','kind','scope','occurredAt','basis','dossierRef'])||!publicId(input.itemId)||!badgeKinds.includes(input.kind)||!bases[input.kind].includes(input.basis)||typeof input.dossierRef!=='string'||!/^dossier-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(input.dossierRef))throw fail('INDEX_EVIDENCE_INPUT_INVALID');
   const n=current();
   return transaction(()=>{
    purge(n);const item=itemRow(input.itemId);
    if(!item)throw fail('INDEX_BADGE_ITEM_UNAVAILABLE');
    const e=validateBadgeEvidence(item,input.kind,{itemId:item.id,kind:input.kind,occurredAt:input.occurredAt,scope:input.scope,status:'confirmed'},n);
    if(Number(db.prepare('SELECT COUNT(*) AS n FROM public_badge_evidence').get().n)>=MAX_ROWS)throw fail('INDEX_CAPACITY');
    if(db.prepare('SELECT 1 FROM public_badge_evidence WHERE item_id=? AND kind=? AND dossier_ref=?').get(item.id,input.kind,input.dossierRef))throw fail('INDEX_EVIDENCE_DUPLICATE');
    const id=randomUUID();
    db.prepare('INSERT INTO public_badge_evidence(id,item_id,snapshot,kind,scope,occurred_at,expires_at,basis,dossier_ref,editor,status,approver) VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL)').run(id,item.id,snapshot(item),input.kind,JSON.stringify(e.scope),e.at,e.expires,input.basis,input.dossierRef,principal.id,'pending');
    audit(id,principal.id,'evidence_submitted',input.basis,n);
    return {id,status:'pending',usableForBadge:false};
   });
  },
  listEvidence(principal){
   if(!libraryRole(principal,'evidence_editor')&&!libraryRole(principal,'evidence_approver'))throw fail('INDEX_EVIDENCE_FORBIDDEN');
   const n=current();
   return transaction(()=>{
    purge(n);
    const rows=libraryRole(principal,'evidence_approver')?db.prepare('SELECT * FROM public_badge_evidence ORDER BY occurred_at DESC,id LIMIT 200').all():db.prepare('SELECT * FROM public_badge_evidence WHERE editor=? ORDER BY occurred_at DESC,id LIMIT 200').all(principal.id);
    return rows.map(r=>({id:r.id,itemId:r.item_id,kind:r.kind,scope:JSON.parse(r.scope),occurredAt:new Date(r.occurred_at).toISOString(),expiresAt:new Date(r.expires_at).toISOString(),basis:r.basis,dossierRef:r.dossier_ref,status:r.status,editorId:r.editor}));
   });
  },
  decideEvidence(principal,id,input){
   if(!libraryRole(principal,'evidence_approver'))throw fail('INDEX_EVIDENCE_FORBIDDEN');
   if(typeof id!=='string'||!only(input,['decision','confirmDossierReviewed'])||!['confirm','reject'].includes(input.decision)||input.decision==='confirm'&&input.confirmDossierReviewed!==true)throw fail('INDEX_EVIDENCE_INPUT_INVALID');
   const n=current(),result=transaction(()=>{
    purge(n);const r=db.prepare("SELECT * FROM public_badge_evidence WHERE id=? AND status='pending'").get(id);
    if(!r)return null;
    if(r.editor===principal.id)throw fail('INDEX_SELF_APPROVAL_FORBIDDEN');
    const item=itemRow(r.item_id);
    if(!item||snapshot(item)!==r.snapshot)throw fail('INDEX_BADGE_EVIDENCE_STALE');
    if(input.decision==='confirm')db.prepare("UPDATE public_badge_evidence SET status='confirmed',approver=? WHERE id=?").run(principal.id,id);
    else db.prepare('DELETE FROM public_badge_evidence WHERE id=?').run(id);
    audit(id,principal.id,input.decision==='confirm'?'evidence_confirmed':'evidence_rejected',r.basis,n);
    return {id,status:input.decision==='confirm'?'confirmed':'rejected',usableForBadge:input.decision==='confirm'};
   });
   if(!result){
    throw fail('INDEX_EVIDENCE_UNAVAILABLE');
   }
   return result;
  },
  revokeEvidence(principal,id){
   if(!libraryRole(principal,'evidence_approver'))throw fail('INDEX_EVIDENCE_FORBIDDEN');
   const n=current();
   return transaction(()=>{
    purge(n);const r=db.prepare('SELECT * FROM public_badge_evidence WHERE id=?').get(id);
    if(!r)throw fail('INDEX_EVIDENCE_UNAVAILABLE');
    db.prepare('DELETE FROM public_badge_evidence WHERE id=?').run(id);
    // Remove affected badge immediately, including pending requests.
    db.prepare('DELETE FROM public_index_badges WHERE evidence_ref=?').run(id);
    audit(id,principal.id,'evidence_revoked','evidence_recheck_required',n);
    return {status:'revoked',usableForBadge:false};
   });
  },
  proposeBadge(principal,input){
   if(!libraryRole(principal,'library_editor'))throw fail('INDEX_REVIEW_FORBIDDEN');
   if(!only(input,['itemId','kind','evidenceRef','reason'])||!publicId(input.itemId)||!badgeKinds.includes(input.kind)||!key(input.evidenceRef)||!badgeReasons[input.kind].includes(input.reason))throw fail('INDEX_BADGE_INPUT_INVALID');
   const n=current();
   return transaction(()=>{
    purge(n);const item=itemRow(input.itemId);
    if(!item)throw fail('INDEX_BADGE_ITEM_UNAVAILABLE');
    const e=badgeEvidence(item,input.kind,input.evidenceRef,n);
    if(input.kind==='editorial_choice'&&(!e.scope.includes(input.reason)||!verifiedBadge(item,n)))throw fail('INDEX_BADGE_VERIFICATION_REQUIRED');
    if(db.prepare('SELECT 1 FROM public_index_badges WHERE item_id=? AND kind=?').get(item.id,input.kind))throw fail('INDEX_BADGE_ALREADY_EXISTS');
    const id=randomUUID();
    db.prepare('INSERT INTO public_index_badges(id,item_id,kind,snapshot,editor,evidence_ref,evidence_fingerprint,scope,reason,evidence_at,expires_at,status,approver) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,NULL)').run(id,item.id,input.kind,snapshot(item),principal.id,input.evidenceRef,e.fingerprint,JSON.stringify(e.scope),input.reason,e.at,e.expires,'pending');
    audit(id,principal.id,'badge_proposed',input.reason,n);
    return {id,status:'pending',kind:input.kind,published:false};
   });
  },
  listBadges(principal){
   if(!libraryRole(principal,'library_editor')&&!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   const n=current();
   return transaction(()=>{
    purge(n);
    const rows=libraryRole(principal,'library_approver')?db.prepare('SELECT * FROM public_index_badges ORDER BY evidence_at DESC,id LIMIT 200').all():db.prepare('SELECT * FROM public_index_badges WHERE editor=? ORDER BY evidence_at DESC,id LIMIT 200').all(principal.id);
    return rows.map(r=>({id:r.id,itemId:r.item_id,kind:r.kind,editorId:r.editor,evidenceRef:r.evidence_ref,scope:JSON.parse(r.scope),reason:r.reason,evidenceDate:new Date(r.evidence_at).toISOString(),expiresAt:new Date(r.expires_at).toISOString(),status:r.status,published:activeBadge(r,itemRow(r.item_id),n)&&(r.kind!=='editorial_choice'||verifiedBadge(itemRow(r.item_id),n))}));
   });
  },
  decideBadge(principal,id,input){
   if(!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   if(typeof id!=='string'||!only(input,['decision','confirmEvidence'])||!['approve','reject'].includes(input.decision)||input.decision==='approve'&&input.confirmEvidence!==true||input.confirmEvidence!==undefined&&typeof input.confirmEvidence!=='boolean')throw fail('INDEX_BADGE_INPUT_INVALID');
   const n=current();
   const result=transaction(()=>{
    purge(n);const r=db.prepare("SELECT * FROM public_index_badges WHERE id=? AND status='pending'").get(id);
    if(!r)return null;
    if(r.editor===principal.id)throw fail('INDEX_SELF_APPROVAL_FORBIDDEN');
    const item=itemRow(r.item_id);
    if(input.decision==='approve'){
     const e=badgeEvidence(item,r.kind,r.evidence_ref,n);
     if(snapshot(item)!==r.snapshot||e.fingerprint!==r.evidence_fingerprint)throw fail('INDEX_BADGE_EVIDENCE_STALE');
     if(r.kind==='editorial_choice'&&!verifiedBadge(item,n))throw fail('INDEX_BADGE_VERIFICATION_REQUIRED');
     db.prepare("UPDATE public_index_badges SET status='approved',approver=? WHERE id=?").run(principal.id,id);
    }else db.prepare('DELETE FROM public_index_badges WHERE id=?').run(id);
    audit(id,principal.id,input.decision==='approve'?'badge_approved':'badge_rejected',r.reason,n);
    return {id,status:input.decision==='approve'?'approved':'rejected',published:input.decision==='approve'};
   });
   if(!result){
    throw fail('INDEX_BADGE_UNAVAILABLE');
   }
   return result;
  },
  revokeBadge(principal,id){
   if(!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   const n=current();
   return transaction(()=>{
    purge(n);if(!db.prepare('DELETE FROM public_index_badges WHERE id=?').run(id).changes)throw fail('INDEX_BADGE_UNAVAILABLE');
    audit(id,principal.id,'badge_revoked','evidence_recheck_required',n);
    return {status:'revoked',published:false};
   });
  },
  listDrafts(principal){
   if(!libraryRole(principal,'library_editor')&&!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   const now=current();
   return transaction(()=>{
    purge(now);
    const rows=libraryRole(principal,'library_approver')?db.prepare('SELECT * FROM public_index_drafts ORDER BY created DESC,id LIMIT 200').all():db.prepare('SELECT * FROM public_index_drafts WHERE editor=? ORDER BY created DESC,id LIMIT 200').all(principal.id);
    return rows.map(r=>{const x=single(JSON.parse(r.body),now);return {id:r.id,editorId:r.editor,kind:x.kind,observation:x.body,matches:matches(x),conflicts:draftConflicts(x),expiresAt:new Date(r.expires_at).toISOString(),status:'pending',published:false}});
   });
  },
  decideDraft(principal,draftId,{decision,reason,acknowledgeMatches=false,conflictReviewToken}={}){
   if(!libraryRole(principal,'library_approver'))throw fail('INDEX_REVIEW_FORBIDDEN');
   if(typeof draftId!=='string'||!['approve','reject'].includes(decision)||!['source_verified','insufficient_evidence','duplicate','identity_uncertain','other'].includes(reason)||typeof acknowledgeMatches!=='boolean'||conflictReviewToken!==undefined&&(typeof conflictReviewToken!=='string'||!/^[a-f0-9]{64}$/.test(conflictReviewToken))||decision==='approve'&&reason!=='source_verified')throw fail('INDEX_REVIEW_INVALID');
   const now=current();
   const result=transaction(()=>{
    purge(now);
    const r=db.prepare('SELECT * FROM public_index_drafts WHERE id=?').get(draftId);
    if(!r)return null;
    if(r.editor===principal.id)throw fail('INDEX_SELF_APPROVAL_FORBIDDEN');
    const x=single(JSON.parse(r.body),now);
    if(decision==='approve'){
     if(db.prepare('SELECT 1 FROM public_recommendation_drafts WHERE draft_id=?').get(draftId))checkRecommendationWrite(x,now);
     const conflicts=draftConflicts(x);
     if(conflicts.blocking)throw fail('INDEX_SOURCE_CONFLICT_REVIEW_REQUIRED');
     if(conflicts.reviewToken&&conflictReviewToken!==conflicts.reviewToken||conflictReviewToken!==undefined&&conflictReviewToken!==conflicts.reviewToken)throw fail('INDEX_CONFLICT_REVIEW_REQUIRED');
     if(matches(x).some(m=>m.match==='possible_match_requires_review')&&!acknowledgeMatches)throw fail('INDEX_MATCH_REVIEW_REQUIRED');
     writeItems([x]);
     if(conflicts.total)audit(draftId,principal.id,'conflict_review_acknowledged','source_verified',now);
    }
    audit(draftId,principal.id,decision==='approve'?'approved':'rejected',reason,now);
    db.prepare('DELETE FROM public_index_drafts WHERE id=?').run(draftId);
    return {id:draftId,status:decision==='approve'?'approved':'rejected',published:decision==='approve',...(decision==='approve'?{itemId:x.id}:{})};
   });
   if(!result){
    throw fail('INDEX_DRAFT_UNAVAILABLE');
   }
   return result;
  },
  reviewHistory(principal){
   if(!libraryRole(principal,'library_audit'))throw fail('INDEX_REVIEW_FORBIDDEN');
   return transaction(()=>{purge(current());return db.prepare('SELECT draft_id AS draftId,actor,action,reason,at FROM public_index_review_audit ORDER BY seq DESC LIMIT 500').all()});
  },
  // Trusted internal callers only; never an HTTP or raw model import.
  // Rights are rechecked; unchanged ordinary observations may refresh without
  // altering reviewed identities, badges or exclusions.
  ingestTrustedPublicVenueObservations(venues){
   if(!Array.isArray(venues)||venues.length>200)throw fail('INDEX_BATCH_INVALID');
   return transaction(()=>{
    const n=current();purge(n);
    const result={status:'index_ingested',inserted:0,refreshed:0,unchanged:0,reviewRequired:0,rejected:0,canApprove:false};
    const labels=new Set(db.prepare("SELECT body FROM public_index_items WHERE kind='venue'").all()
     .flatMap(row=>modelVenueLabelKeys(JSON.parse(row.body))));
    for(const venue of venues)result[ingestModelVenue(venue,n,labels)]++;
    return result;
   });
  },
  importBatch(raw){
   if(!fixtureImport)throw fail('INDEX_IMPORT_REVIEW_REQUIRED');
   const now=current(),items=validateBatch(raw,policies,now);
   return transaction(()=>{
    purge(now);
    writeItems(items);
    return {imported:items.length,venues:items.filter(x=>x.kind==='venue').map(x=>x.id),sessions:items.filter(x=>x.kind==='session').map(x=>x.id),canApprove:false};
   });
  },
  lookup(destination,{startDate,endDate,query}={}){
   if(!text(destination,200)||!date(startDate)||!date(endDate)||endDate<startDate||Date.parse(endDate)-Date.parse(startDate)>44*DAY||query!==undefined&&!text(query))throw fail('INDEX_LOOKUP_INVALID');
   return transaction(()=>{
    const n=current();purge(n);
    const rows=db.prepare('SELECT id,parent,kind,body,policy_id,expires_at FROM public_index_items WHERE destination=? ORDER BY checked DESC,id LIMIT 10001').all(norm(destination)).filter(r=>!excluded(r,n));
    const venues=rows.filter(r=>r.kind==='venue').map(r=>({...JSON.parse(r.body),canonicalId:groupOf(JSON.parse(r.body).id),badges:publicBadges(JSON.parse(r.body).id,n),expiresAt:new Date(r.expires_at).toISOString(),allowSearchHints:policies.get(r.policy_id).allowSearchHints,identityStatus:'historical_source_observation',recheckRequired:true})).filter(v=>query===undefined||[v.name,...v.aliases].some(a=>norm(a)===norm(query))).slice(0,50);
    const selected=new Set(venues.map(v=>v.id));
    const sessions=rows.filter(r=>r.kind==='session').map(r=>({...JSON.parse(r.body),canonicalId:groupOf(JSON.parse(r.body).id),badges:publicBadges(JSON.parse(r.body).id,n),expiresAt:new Date(r.expires_at).toISOString(),status:'historical_session_hint',scheduleConfirmed:false,price:null,availability:null,recheckRequired:true})).filter(s=>selected.has(s.venueId)&&s.date>=startDate&&s.date<=endDate).slice(0,100);
    // Only explicit venue-hint permission allows names/URLs to go to search.
    // Session times/prices and personal trip preferences are never indexed
    // or sent as cached facts to the next discovery call.
    const hintGroups=new Set();
    const hints=venues.filter(v=>{
     if(!v.allowSearchHints){
      return false;
     }
     const k=v.canonicalId??v.id;
     if(hintGroups.has(k)){
      return false;
     }
     hintGroups.add(k);return true;
    }).slice(0,12).map(v=>({name:v.name,aliases:v.aliases,city:v.city,country:v.country,sourceUrl:v.sourceUrl}));
    return {status:'index_examined',venues,sessions,hints,canApprove:false,externalDiscoveryRequired:true,note:'مرشحات تاريخية مرخصة للتخزين وفق سياسة المشغل؛ لا تؤكد الموقع أو الموعد أو السعر أو التوفر.'};
   });
  },
  // Internal, read-only library source for model tasks. It is not a provider
  // invocation, a booking check or a new HTTP operation.
  modelPlaceKnowledge(input){
   if(!only(input,['destination','query'])||!text(input.destination,200)||input.query!==undefined&&!text(input.query))throw fail('INDEX_LOOKUP_INVALID');
   return transaction(()=>{
    const n=current();purge(n);
    // The traveler and the source may name one city in different languages.
    const city=cityKey(input.destination);
    const spellings=db.prepare("SELECT DISTINCT destination FROM public_index_items WHERE kind='venue'").all()
     .map(row=>row.destination).filter(destination=>cityKey(destination)===city);
    const rows=db.prepare("SELECT id,parent,body,policy_id,expires_at FROM public_index_items WHERE destination IN (SELECT value FROM json_each(?)) AND kind='venue' ORDER BY checked DESC,id LIMIT 10001").all(JSON.stringify(spellings));
    const observations=[];
    for(const row of rows){
     if(!policies.get(row.policy_id)?.allowSearchHints||excluded(row,n))continue;
     const {name,aliases,city,country,sourceUrl,checkedAt}=JSON.parse(row.body);
     if(input.query!==undefined&&![name,...aliases].some(a=>norm(a)===norm(input.query)))continue;
     const identity=placeIdentity.byObservation(row.id);
     if(identity?.observationState!=='present')continue;
     // Keep observations separate even when labels match. Only an actual
     // reviewed canonical identity may establish shared place equivalence.
     observations.push({placeId:identity.placeId,canonicalPlaceId:identity.canonicalPlaceId??null,
      name,aliases,city,country,sourceUrl,checkedAt,expiresAt:new Date(row.expires_at).toISOString(),
      identityBasis:identity.identityBasis,branchIdentityVerified:identity.branchIdentityVerified,recheckRequired:true});
     // Reuse the existing per-request hint budget; it is not a catalog cap.
     if(observations.length===12)break;
    }
    return {status:'index_examined',observations,canApprove:false,externalDiscoveryRequired:true};
   });
  },
  // Internal identity references only; existing public/HTTP envelopes and
  // lookup eligibility are unchanged. Never use identity as verification.
  placeIdentityForObservation:id=>transaction(()=>{purge(current());return placeIdentity.byObservation(id)}),
  resolvePlaceIdentity:id=>transaction(()=>{purge(current());return placeIdentity.byPlace(id)}),
  purge:()=>transaction(()=>({removedDirectRows:purge(current())})),
  close:()=>db.close()
 };
}
// Reserved example-domain synthetic fixtures only. Never enable in a
// production service or CLI; callers with database write access are trusted.
export function openFixturePublicIndex(path,policy,options={}){
 return openPublicIndex(path,policy,{...options,fixtureImport:true});
}
export function configuredIndexLookup(env=process.env){
 if(!env.RIHLA_INDEX_POLICY_FILE)return undefined;
 return input=>{
  const file=env.RIHLA_INDEX_POLICY_FILE,path=env.RIHLA_INDEX_DB||fallback;
  if(!isAbsolute(file))throw fail('INDEX_POLICY_PATH_INVALID');
  const policy=JSON.parse(readFileSync(file,'utf8')),db=openPublicIndex(path,policy);
  try{return db.lookup(input.destination,{startDate:input.startDate,endDate:input.endDate})}finally{db.close()}
 };
}
export function indexPath(env=process.env){return env.RIHLA_INDEX_DB||fallback}

