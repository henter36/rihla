// #5: independent, opt-in recommendation delivery ledger. Only trusted
// response adapters call recordDelivered after delivering a recommendation.
// This is not visit/view tracking, a public API, or automatic publication.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {normalizePublicObservation,validateIndexPolicy} from './public-index.mjs';
const DAY=86400000,MAX_ROWS=50000,MAX_EVENTS=200000;
const fail=code=>Object.assign(Error(code),{code});
const only=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const key=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const stamp=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(x)&&Number.isFinite(Date.parse(x))?Date.parse(x):null;
const surfaces=['discovery','itinerary','alternative','replan'];
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function recommendationPolicyTemplate(){return {version:1,engineVersions:[],grants:[]}}
function grantsFor(raw,indexPolicy){
 if(!only(raw,['version','engineVersions','grants'])||raw.version!==1||!Array.isArray(raw.engineVersions)||raw.engineVersions.length>20||!raw.engineVersions.every(key)||!Array.isArray(raw.grants)||raw.grants.length>60)throw fail('RECOMMENDATION_POLICY_INVALID');
 const index=validateIndexPolicy(indexPolicy),grants=new Map();
 for(const g of raw.grants){
  if(!only(g,['id','mode','permissionBasis','approvedUntil','retentionDays','indexPolicyId','allowDraftHandoff'])||!key(g.id)||grants.has(g.id)||!['identity','aggregate'].includes(g.mode)||typeof g.permissionBasis!=='string'||!g.permissionBasis.trim()||g.permissionBasis.length>1000||stamp(g.approvedUntil)===null||!Number.isInteger(g.retentionDays)||g.retentionDays<1||g.retentionDays>30)throw fail('RECOMMENDATION_POLICY_INVALID');
  const linked=g.mode==='identity'?index.get(g.indexPolicyId):null;
  if(g.mode==='identity'&&!key(g.indexPolicyId)||g.mode==='aggregate'&&g.indexPolicyId!==undefined||g.allowDraftHandoff!==undefined&&typeof g.allowDraftHandoff!=='boolean'||g.mode==='aggregate'&&g.allowDraftHandoff===true)throw fail('RECOMMENDATION_POLICY_INVALID');
  // Fingerprint policy only, never hash a restricted provider identity.
  const until=Math.min(stamp(g.approvedUntil),g.mode==='identity'?(linked?.until??0):Infinity);
  grants.set(g.id,{...g,until,fingerprint:hash([g.id,g.mode,g.permissionBasis,g.approvedUntil,g.retentionDays,g.indexPolicyId??null,linked?.fingerprint??null,g.allowDraftHandoff===true])});
 }
 return grants;
}
export function openRecommendationLedger(path,policy,indexPolicy,{clock=Date.now}={}){
 if(typeof path!=='string'||!isAbsolute(path)||path.includes('\0'))throw fail('RECOMMENDATION_PATH_INVALID');
 const grants=grantsFor(policy,indexPolicy),engines=new Set(policy.engineVersions);
 const db=new DatabaseSync(path);
 try{db.exec(`PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS recommendation_daily(
  grant_id TEXT NOT NULL,fingerprint TEXT NOT NULL,day TEXT NOT NULL,surface TEXT NOT NULL,engine TEXT NOT NULL,
  public_id TEXT NOT NULL,body TEXT,expires_at INTEGER NOT NULL,n INTEGER NOT NULL,
  PRIMARY KEY(grant_id,day,surface,engine,public_id));
 CREATE TABLE IF NOT EXISTS recommendation_events(
  id TEXT PRIMARY KEY NOT NULL,grant_id TEXT NOT NULL,fingerprint TEXT NOT NULL,expires_at INTEGER NOT NULL);
 `)}catch(e){db.close();throw e}
 const now=()=>{const n=clock();if(!Number.isSafeInteger(n)||n<0||!Number.isFinite(new Date(n).getTime()))throw fail('RECOMMENDATION_CLOCK_INVALID');return n};
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}};
 function purge(n){
  for(const table of ['recommendation_daily','recommendation_events']){
   db.prepare('DELETE FROM '+table+' WHERE expires_at<=?').run(n);
   for(const r of db.prepare('SELECT DISTINCT grant_id,fingerprint FROM '+table).all()){
    const g=grants.get(r.grant_id);
    if(!g||g.until<=n||g.fingerprint!==r.fingerprint)db.prepare('DELETE FROM '+table+' WHERE grant_id=? AND fingerprint=?').run(r.grant_id,r.fingerprint);
   }
  }
 }
 return Object.freeze({
  recordDelivered(event){
   if(!only(event,['eventId','grantId','surface','engineVersion','observation'])||!uuid(event.eventId)||!key(event.grantId)||!surfaces.includes(event.surface)||!engines.has(event.engineVersion))throw fail('RECOMMENDATION_EVENT_INVALID');
   const n=now(),g=grants.get(event.grantId);
   // Default deny. Even random event IDs are not retained without permission.
   if(!g||g.until<=n)return tx(()=>{purge(n);return {status:'not_retained',counted:false}});
   if(g.mode==='aggregate'&&Object.hasOwn(event,'observation'))throw fail('RECOMMENDATION_AGGREGATE_IDENTITY_FORBIDDEN');
   const x=g.mode==='identity'?normalizePublicObservation(event.observation,indexPolicy,n):null;
   if(x&&x.policyId!==g.indexPolicyId)throw fail('RECOMMENDATION_SOURCE_MISMATCH');
   const day=new Date(n).toISOString().slice(0,10),expiry=Math.min(g.until,Date.parse(day)+g.retentionDays*DAY,x?.expiresAt??Infinity);
   const publicId=x?.id??'',body=x?JSON.stringify({kind:x.kind,destination:x.destination,...x.body}):null;
   return tx(()=>{
    purge(n);
    if(db.prepare('SELECT 1 FROM recommendation_events WHERE id=?').get(event.eventId))return {status:'duplicate',counted:false};
    if(Number(db.prepare('SELECT COUNT(*) AS n FROM recommendation_events').get().n)>=MAX_EVENTS)throw fail('RECOMMENDATION_CAPACITY');
    db.prepare('INSERT INTO recommendation_events VALUES(?,?,?,?)').run(event.eventId,g.id,g.fingerprint,expiry);
    db.prepare(`INSERT INTO recommendation_daily VALUES(?,?,?,?,?,?,?,?,1)
     ON CONFLICT(grant_id,day,surface,engine,public_id) DO UPDATE SET n=n+1,expires_at=min(expires_at,excluded.expires_at)`)
     .run(g.id,g.fingerprint,day,event.surface,event.engineVersion,publicId,body,expiry);
    if(Number(db.prepare('SELECT COUNT(*) AS n FROM recommendation_daily').get().n)>MAX_ROWS)throw fail('RECOMMENDATION_CAPACITY');
    return {status:x?'identity_counted':'aggregate_only_counted',counted:true};
   });
  },
  // Re-read from the current permitted ledger, not a client-supplied copy
  // of a review queue result. An independent, explicit transfer grant is
  // required, in addition to index storage rights.
  candidateForDraft(principal,publicId){
   if(!key(principal?.id)||!Array.isArray(principal.roles)||!principal.roles.includes('library_editor'))throw fail('RECOMMENDATION_FORBIDDEN');
   if(typeof publicId!=='string'||!/^(venue|session):[a-f0-9]{64}$/.test(publicId))throw fail('RECOMMENDATION_ID_INVALID');
   const n=now();
   const result=tx(()=>{
    purge(n);
    const rows=db.prepare('SELECT grant_id,body FROM recommendation_daily WHERE public_id=? AND body IS NOT NULL ORDER BY day DESC,grant_id,surface,engine').all(publicId);
    const candidates=[];
    for(const row of rows){
     const g=grants.get(row.grant_id);
     if(g?.mode!=='identity'||g.allowDraftHandoff!==true)continue;
     const b=JSON.parse(row.body);
     const common={policyId:b.policyId,sourceKey:b.sourceKey,destination:b.destination,name:b.name,sourceUrl:b.sourceUrl,checkedAt:b.checkedAt};
     const raw=b.kind==='venue'?{version:1,venues:[{...common,aliases:b.aliases,city:b.city,country:b.country}],sessions:[]}:
      {version:1,venues:[],sessions:[{...common,venueId:b.venueId,date:b.date,zone:b.zone,start:b.start,end:b.end}]};
     const x=normalizePublicObservation(raw,indexPolicy,n);
     if(x.id!==publicId||x.policyId!==g.indexPolicyId)throw fail('RECOMMENDATION_SOURCE_MISMATCH');
     candidates.push({raw,checkedAt:Date.parse(b.checkedAt)});
    }
    candidates.sort((a,b)=>b.checkedAt-a.checkedAt);
    return candidates[0]?.raw??null;
   });
   if(!result)throw fail('RECOMMENDATION_HANDOFF_UNAVAILABLE');
   return result;
  },
  reviewQueue(principal){
   if(!key(principal?.id)||!Array.isArray(principal.roles)||!principal.roles.includes('library_editor')&&!principal.roles.includes('library_approver'))throw fail('RECOMMENDATION_FORBIDDEN');
   return tx(()=>{
    purge(now());
    const rows=db.prepare('SELECT grant_id,day,surface,engine,public_id,body,n FROM recommendation_daily ORDER BY day DESC,n DESC').all();
    const identities=new Map(),bySurface=Object.fromEntries(surfaces.map(s=>[s,0]));let aggregateOnly=0,identified=0;
    for(const r of rows){
     bySurface[r.surface]+=r.n;
     if(!r.public_id){aggregateOnly+=r.n;continue}
     identified+=r.n;
     let entry=identities.get(r.public_id);
     const observation=JSON.parse(r.body);
     if(!entry){entry={observation,deliveries:0,lastDay:r.day,bySurface:{},byEngine:{},handoffPermitted:false,handoffCheckedAt:null};identities.set(r.public_id,entry)}
     if(Date.parse(observation.checkedAt)>Date.parse(entry.observation.checkedAt))entry.observation=observation;
     if(grants.get(r.grant_id)?.allowDraftHandoff===true){
      entry.handoffPermitted=true;
      if(entry.handoffCheckedAt===null||Date.parse(observation.checkedAt)>Date.parse(entry.handoffCheckedAt))entry.handoffCheckedAt=observation.checkedAt;
     }
     entry.deliveries+=r.n;entry.bySurface[r.surface]=(entry.bySurface[r.surface]??0)+r.n;entry.byEngine[r.engine]=(entry.byEngine[r.engine]??0)+r.n;
    }
    const items=[...identities.values()].sort((a,b)=>b.deliveries-a.deliveries||a.observation.id.localeCompare(b.observation.id));
    return {items:items.slice(0,500),distinctIdentities:items.length,truncated:items.length>500,identifiedDeliveries:identified,aggregateOnlyDeliveries:aggregateOnly,bySurface,
     unrecordableDeliveries:'unknown',semantics:'delivered_not_viewed_or_visited',published:false};
   });
  },
  purge:()=>tx(()=>{purge(now());return {status:'purged'}}),
  close:()=>db.close()
 });
}
