// Operator-curated public index. No automated ingestion of provider results.
// Storage and outbound search-hint permissions are distinct, fail closed.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync} from 'node:fs';
import {dirname,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
const DAY=86400000,MAX_ROWS=10000;
const fallback=fileURLToPath(new URL('../.rihla-research/public-index.sqlite',import.meta.url));
const fail=code=>Object.assign(Error(code),{code});
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const text=(x,max=240)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const key=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(x);
const norm=x=>x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const clock=x=>Number.isSafeInteger(x)&&x>=0;
const stamp=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(x)&&Number.isFinite(Date.parse(x))?Date.parse(x):null;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const time=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
const host=x=>typeof x==='string'&&x.length<=253&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(x);
const prefix=x=>typeof x==='string'&&x.length<=300&&/^\/[A-Za-z0-9/_~.+-]*$/.test(x)&&!x.includes('..')&&(x==='/'||!x.endsWith('/'));
function permittedURL(raw,p){
 try{const u=new URL(raw);if(!text(raw,2000)||u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.hostname!==p.host||!(p.pathPrefix==='/'||u.pathname===p.pathPrefix||u.pathname.startsWith(p.pathPrefix+'/'))||u.pathname.includes('%'))return null;return u.href}catch{return null}
}
export function policyTemplate(){return {version:1,policies:[]}}
export function validateIndexPolicy(raw){
 if(!only(raw,['version','policies'])||raw.version!==1||!Array.isArray(raw.policies)||raw.policies.length>60)throw fail('INDEX_POLICY_INVALID');
 const seen=new Set(),out=new Map();
 for(const p of raw.policies){
  if(!only(p,['id','host','pathPrefix','permission','permissionBasis','approvedUntil','venueDays','sessionDays','allowSearchHints'])||!key(p.id)||seen.has(p.id)||!host(p.host)||!prefix(p.pathPrefix)||p.permission!=='operator_reviewed_storage_allowed'||!text(p.permissionBasis,1000)||stamp(p.approvedUntil)===null||!Number.isInteger(p.venueDays)||p.venueDays<1||p.venueDays>365||!Number.isInteger(p.sessionDays)||p.sessionDays<1||p.sessionDays>30||typeof p.allowSearchHints!=='boolean')throw fail('INDEX_POLICY_INVALID');
  // Do not use this manual import to circumvent restricted map data storage.
  if(/(?:^|\.)(?:google(?:\.[a-z]{2,3}){1,2}|googleapis\.com|gstatic\.com|googleusercontent\.com|maps\.app\.goo\.gl|goo\.gl)$/.test(p.host))throw fail('INDEX_RESTRICTED_SOURCE');
  seen.add(p.id);
  const canonical={id:p.id,host:p.host,pathPrefix:p.pathPrefix,permission:p.permission,permissionBasis:p.permissionBasis,approvedUntil:p.approvedUntil,venueDays:p.venueDays,sessionDays:p.sessionDays,allowSearchHints:p.allowSearchHints};
  out.set(p.id,{...canonical,fingerprint:hash(canonical),until:stamp(p.approvedUntil)});
 }
 return out;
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
  if(seen.has(id))throw fail('INDEX_DUPLICATE_ITEM');seen.add(id);
  return {...c,id,kind:'venue',destination:norm(x.destination),parent:null,body:{id,name:x.name,aliases:[...new Map(x.aliases.map(a=>[norm(a),a])).values()],city:x.city,country:x.country,sourceUrl:permittedURL(x.sourceUrl,c.p),checkedAt:x.checkedAt,policyId:c.p.id,sourceKey:x.sourceKey}};
 });
 const sessions=raw.sessions.map(x=>{
  if(!only(x,['policyId','sourceKey','destination','name','venueId','date','zone','start','end','sourceUrl','checkedAt'])||typeof x.venueId!=='string'||!/^venue:[a-f0-9]{64}$/.test(x.venueId)||!date(x.date)||!time(x.start)||!time(x.end)||x.end<=x.start||!text(x.zone,100))throw fail('INDEX_SESSION_INVALID');
  try{new Intl.DateTimeFormat('en',{timeZone:x.zone})}catch{throw fail('INDEX_SESSION_INVALID')}
  const c=common(x,'session'),id='session:'+hash([c.p.id,x.sourceKey,x.venueId,x.date,x.zone,x.start,x.end]);
  if(seen.has(id))throw fail('INDEX_DUPLICATE_ITEM');seen.add(id);
  return {...c,id,kind:'session',destination:norm(x.destination),parent:x.venueId,body:{id,name:x.name,venueId:x.venueId,date:x.date,zone:x.zone,start:x.start,end:x.end,sourceUrl:permittedURL(x.sourceUrl,c.p),checkedAt:x.checkedAt,policyId:c.p.id,sourceKey:x.sourceKey}};
 });
 return [...venues,...sessions];
}
export function openPublicIndex(path,policy,{clock:nowFn=Date.now}={}){
 if(typeof path!=='string'||!isAbsolute(path)||path.includes('\0'))throw fail('INDEX_PATH_INVALID');
 const policies=validateIndexPolicy(policy);
 mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const db=new DatabaseSync(path);
 try{db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS public_index_items(id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('venue','session')),destination TEXT NOT NULL,policy_id TEXT NOT NULL,policy_fingerprint TEXT NOT NULL,checked INTEGER NOT NULL,expires_at INTEGER NOT NULL,parent TEXT REFERENCES public_index_items(id) ON DELETE CASCADE,body TEXT NOT NULL); CREATE INDEX IF NOT EXISTS public_index_destination ON public_index_items(destination,kind,expires_at);")}catch(e){db.close();throw e}
 function current(){const n=nowFn();if(!clock(n))throw fail('INDEX_CLOCK_INVALID');return n}
 function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}
 function purge(now){
  // Any policy change (including shortened rights), removal or expiry
  // invalidates observations until deliberately re-imported.
  const rows=db.prepare('SELECT id,policy_id,policy_fingerprint,expires_at FROM public_index_items').all();
  const del=db.prepare('DELETE FROM public_index_items WHERE id=?');
  let removed=0;
  for(const r of rows){const p=policies.get(r.policy_id);if(!p||p.fingerprint!==r.policy_fingerprint||p.until<=now||r.expires_at<=now)removed+=Number(del.run(r.id).changes);}
  return removed; // cascaded session deletions may not be counted here
 }
 return {
  importBatch(raw){
   const now=current(),items=validateBatch(raw,policies,now);
   return transaction(()=>{
    purge(now);
    const get=db.prepare('SELECT kind,destination,checked,body,parent FROM public_index_items WHERE id=?');
    const write=db.prepare('INSERT INTO public_index_items VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET checked=excluded.checked,expires_at=excluded.expires_at,body=excluded.body,policy_fingerprint=excluded.policy_fingerprint');
    for(const x of items){
     const old=get.get(x.id);
     if(old&&(old.kind!==x.kind||old.destination!==x.destination||old.parent!==x.parent||old.checked>x.checked))throw fail('INDEX_IDENTITY_OR_TIME_CONFLICT');
     if(old&&x.kind==='venue'){
      const v=JSON.parse(old.body);
      if(norm(v.city)!==norm(x.body.city)||norm(v.country)!==norm(x.body.country))throw fail('INDEX_IDENTITY_OR_TIME_CONFLICT');
     }
     if(x.parent){const v=get.get(x.parent);if(!v||v.kind!=='venue'||v.destination!==x.destination)throw fail('INDEX_VENUE_REFERENCE_REQUIRED')}
     write.run(x.id,x.kind,x.destination,x.p.id,x.p.fingerprint,x.checked,x.expiresAt,x.parent,JSON.stringify(x.body));
    }
    if(Number(db.prepare('SELECT COUNT(*) AS n FROM public_index_items').get().n)>MAX_ROWS)throw fail('INDEX_CAPACITY');
    return {imported:items.length,venues:items.filter(x=>x.kind==='venue').map(x=>x.id),sessions:items.filter(x=>x.kind==='session').map(x=>x.id),canApprove:false};
   });
  },
  lookup(destination,{startDate,endDate,query}={}){
   if(!text(destination,200)||!date(startDate)||!date(endDate)||endDate<startDate||Date.parse(endDate)-Date.parse(startDate)>44*DAY||query!==undefined&&!text(query))throw fail('INDEX_LOOKUP_INVALID');
   return transaction(()=>{
    purge(current());
    const rows=db.prepare('SELECT kind,body,policy_id,expires_at FROM public_index_items WHERE destination=? ORDER BY checked DESC,id LIMIT 10001').all(norm(destination));
    const venues=rows.filter(r=>r.kind==='venue').map(r=>({...JSON.parse(r.body),expiresAt:new Date(r.expires_at).toISOString(),allowSearchHints:policies.get(r.policy_id).allowSearchHints,identityStatus:'historical_source_observation',recheckRequired:true})).filter(v=>query===undefined||[v.name,...v.aliases].some(a=>norm(a)===norm(query))).slice(0,50);
    const selected=new Set(venues.map(v=>v.id));
    const sessions=rows.filter(r=>r.kind==='session').map(r=>({...JSON.parse(r.body),expiresAt:new Date(r.expires_at).toISOString(),status:'historical_session_hint',scheduleConfirmed:false,price:null,availability:null,recheckRequired:true})).filter(s=>selected.has(s.venueId)&&s.date>=startDate&&s.date<=endDate).slice(0,100);
    // Only explicit venue-hint permission allows names/URLs to go to search.
    // Session times/prices and personal trip preferences are never indexed
    // or sent as cached facts to the next discovery call.
    const hints=venues.filter(v=>v.allowSearchHints).slice(0,12).map(v=>({name:v.name,aliases:v.aliases,city:v.city,country:v.country,sourceUrl:v.sourceUrl}));
    return {status:'index_examined',venues,sessions,hints,canApprove:false,externalDiscoveryRequired:true,note:'مرشحات تاريخية مرخصة للتخزين وفق سياسة المشغل؛ لا تؤكد الموقع أو الموعد أو السعر أو التوفر.'};
   });
  },
  purge:()=>transaction(()=>({removedDirectRows:purge(current())})),
  close:()=>db.close()
 };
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
