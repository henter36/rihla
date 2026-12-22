// #5: stable, opaque venue identity inside the existing public index DB.
// Source anchors remain stable. Independently reviewed cross-source groups
// add a separate opaque shared identity, without rewriting source anchors.
import {createHash,randomUUID} from 'node:crypto';
import {publicPageQueryAllowed} from './public-source-url.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const norm=value=>value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const fail=()=>Object.assign(new Error('INDEX_PLACE_IDENTITY_INPUT_INVALID'),{code:'INDEX_PLACE_IDENTITY_INPUT_INVALID'});
const reviewError=code=>Object.assign(new Error(code),{code});
const observationId=value=>typeof value==='string'&&/^venue:[a-f0-9]{64}$/.test(value);
const placeId=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);

// Retain only the minimum alias evidence while storage permission remains
// continuously valid. Freshness and outbound search permission are not rights.
function legacyRightsSignature(policy){
 return hash([policy.id,policy.host,policy.pathPrefix,policy.permission,policy.permissionBasis]);
}
// Plain pages do not depend on an optional query grant. Query pages retain
// only a fingerprint of the authorized rule, never the URL or its values.
function scopePrefix(policy){
 return 'page-scope-v1:'+legacyRightsSignature(policy)+':';
}
function rightsSignature(policy,hasQuery){
 const rule=hasQuery&&policy.pageQuery?{...policy.pageQuery,params:policy.pageQuery.params.toSorted((a,b)=>a.name.localeCompare(b.name,'en'))}:null;
 return scopePrefix(policy)+hash(rule);
}
function validRightsSignature(policy,signature){
 return signature===rightsSignature(policy,false)||
  Boolean(policy.pageQuery&&signature===rightsSignature(policy,true));
}
function observationRightsSignature(policy,body){
 try{
  const url=new URL(body.sourceUrl);
  return publicPageQueryAllowed(url,policy.pageQuery)?rightsSignature(policy,Boolean(url.search)):null;
 }catch{return null}
}
function locality(destination,body){
 return hash([norm(destination),norm(body.city),norm(body.country)]);
}
function labels(body){
 return [...new Set([body.name,...body.aliases].map(label=>hash(norm(label))))];
}
function sameName(previous,next){
 // A primary name may move to or from an explicitly reviewed alias; an
 // alias-only overlap is not sufficient. Exact source key is required too.
 return previous.includes(next[0])||next.includes(previous[0]);
}
function sameObservation(link,destination,body,policy){
 return link&&validRightsSignature(policy,link.rights_signature)&&
  link.locality_signature===locality(destination,body)&&sameName(JSON.parse(link.label_signatures),labels(body));
}

// Only called inside the existing index transactions. No independent store,
// external calls, raw source fields, owner/trip input, or public route.
export function createPublicPlaceIdentityRegistry(db,policies){
 db.exec(`
  CREATE TABLE IF NOT EXISTS public_place_entities(
   id TEXT PRIMARY KEY NOT NULL
  );
  CREATE TABLE IF NOT EXISTS public_place_source_links(
   observation_id TEXT PRIMARY KEY NOT NULL,
   place_id TEXT NOT NULL REFERENCES public_place_entities(id),
   policy_id TEXT NOT NULL,
   rights_signature TEXT NOT NULL,
   rights_until INTEGER NOT NULL,
   locality_signature TEXT NOT NULL,
   label_signatures TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS public_place_source_policy ON public_place_source_links(policy_id,rights_signature);
  CREATE INDEX IF NOT EXISTS public_place_source_place ON public_place_source_links(place_id);
  CREATE INDEX IF NOT EXISTS public_place_source_expiry ON public_place_source_links(rights_until);
  CREATE TABLE IF NOT EXISTS public_place_reviewed_members(
   observation_id TEXT PRIMARY KEY NOT NULL REFERENCES public_place_source_links(observation_id) ON DELETE CASCADE,
   anchor_id TEXT NOT NULL REFERENCES public_place_entities(id),
   group_id TEXT NOT NULL REFERENCES public_place_entities(id)
  );
  CREATE INDEX IF NOT EXISTS public_place_reviewed_group ON public_place_reviewed_members(group_id);
  CREATE TABLE IF NOT EXISTS public_place_reviewed_aliases(
   legacy_group_id TEXT PRIMARY KEY NOT NULL,
   group_id TEXT NOT NULL REFERENCES public_place_entities(id)
  );
  CREATE INDEX IF NOT EXISTS public_place_reviewed_alias_group ON public_place_reviewed_aliases(group_id);
 `);
 const find=db.prepare('SELECT * FROM public_place_source_links WHERE observation_id=?');
 const entity=db.prepare('INSERT INTO public_place_entities(id) VALUES(?)');
 const write=db.prepare(`INSERT INTO public_place_source_links(observation_id,place_id,policy_id,rights_signature,rights_until,locality_signature,label_signatures)
  VALUES(?,?,?,?,?,?,?) ON CONFLICT(observation_id) DO UPDATE SET place_id=excluded.place_id,policy_id=excluded.policy_id,
  rights_signature=excluded.rights_signature,rights_until=excluded.rights_until,
  locality_signature=excluded.locality_signature,label_signatures=excluded.label_signatures`);
 const currentRow=db.prepare("SELECT 1 FROM public_index_items WHERE id=? AND kind='venue'");
 const storedEntity=db.prepare('SELECT 1 FROM public_place_entities WHERE id=?');
 const linksForPlace=db.prepare('SELECT * FROM public_place_source_links WHERE place_id=? ORDER BY observation_id');
 const missing=db.prepare("SELECT i.id,i.destination,i.body,i.policy_id FROM public_index_items i LEFT JOIN public_place_source_links l ON l.observation_id=i.id WHERE i.kind='venue' AND l.observation_id IS NULL");
 const expire=db.prepare('DELETE FROM public_place_source_links WHERE rights_until<=?');
 const groups=db.prepare('SELECT DISTINCT policy_id,rights_signature FROM public_place_source_links');
 const revoke=db.prepare('DELETE FROM public_place_source_links WHERE policy_id=? AND rights_signature=?');
 const renew=db.prepare('UPDATE public_place_source_links SET rights_until=? WHERE policy_id=? AND rights_signature=? AND rights_until<>?');
 const scopedRows=db.prepare("SELECT l.observation_id,i.body FROM public_place_source_links l JOIN public_index_items i ON i.id=l.observation_id AND i.policy_id=l.policy_id AND i.kind='venue' WHERE l.policy_id=? AND l.rights_signature=?");
 const upgradeScope=db.prepare('UPDATE public_place_source_links SET rights_signature=?,rights_until=? WHERE observation_id=? AND rights_signature=?');
 const detach=db.prepare('DELETE FROM public_place_reviewed_members WHERE observation_id=?');
 const reviewed=db.prepare('SELECT group_id FROM public_place_reviewed_members WHERE observation_id=? AND anchor_id=?');
 const groupLinks=db.prepare('SELECT l.* FROM public_place_source_links l JOIN public_place_reviewed_members m ON m.observation_id=l.observation_id AND m.anchor_id=l.place_id WHERE m.group_id=? ORDER BY l.observation_id');
 const alias=db.prepare('SELECT group_id FROM public_place_reviewed_aliases WHERE legacy_group_id=?');
 const addAlias=db.prepare('INSERT OR IGNORE INTO public_place_reviewed_aliases VALUES(?,?)');
 const addMember=db.prepare('INSERT OR IGNORE INTO public_place_reviewed_members VALUES(?,?,?)');
 const addGroup=db.prepare('INSERT OR IGNORE INTO public_place_entities(id) VALUES(?)');
 const aliasesFor=db.prepare('SELECT legacy_group_id FROM public_place_reviewed_aliases WHERE group_id=? ORDER BY legacy_group_id');
 const removeGroup=db.prepare('DELETE FROM public_place_reviewed_members WHERE group_id=?');
 const removeAliases=db.prepare('DELETE FROM public_place_reviewed_aliases WHERE group_id=?');
 const legacyGroups=db.prepare("SELECT g.id FROM public_identity_groups g LEFT JOIN public_place_reviewed_aliases a ON a.legacy_group_id=g.id WHERE g.kind='venue' AND a.legacy_group_id IS NULL ORDER BY g.id");
 const legacyMembers=db.prepare('SELECT item_id FROM public_identity_members WHERE group_id=? ORDER BY item_id');
 const liveReview=db.prepare('SELECT 1 FROM public_identity_members m JOIN public_place_reviewed_aliases a ON a.legacy_group_id=m.group_id WHERE m.item_id=? AND a.group_id=?');
 const reviewGroup=link=>reviewed.get(link.observation_id,link.place_id)?.group_id??null;
 function reviewedPlan(legacyId,ids){
  if(!placeId(legacyId)||ids.length<2)throw fail();
  const links=ids.map(id=>find.get(id));
  if(links.some(link=>!link))throw reviewError('INDEX_IDENTITY_LINK_CONFLICT');
  const idsOfGroups=new Set([alias.get(legacyId)?.group_id,...links.map(link=>reviewGroup(link))].filter(Boolean));
  // Never merge two previously approved identities without their own review.
  if(idsOfGroups.size>1)throw reviewError('INDEX_IDENTITY_GROUP_MERGE_REVIEW_REQUIRED');
  const groupId=idsOfGroups.values().next().value??legacyId;
  const all=new Map([...groupLinks.all(groupId),...links].map(link=>[link.observation_id,link]));
  const hosts=new Set();
  // The durable group may still include a stale source observation. Its
  // continuously authorized identity evidence is not permission to merge
  // another key on the same host or a different locality.
  for(const link of all.values()){
   const host=policies.get(link.policy_id)?.host;
   if(!host||hosts.has(host)||link.locality_signature!==links[0].locality_signature)throw reviewError('INDEX_IDENTITY_LINK_CONFLICT');
   hosts.add(host);
  }
  return {groupId,links};
 }
 function linkReviewed(legacyId,ids){
  const {groupId,links}=reviewedPlan(legacyId,ids);
  addGroup.run(groupId);
  addAlias.run(legacyId,groupId);
  for(const link of links)addMember.run(link.observation_id,link.place_id,groupId);
 }
 function backfillReviewed(){
  for(const row of legacyGroups.all()){
   // Only groups still approved in the current index are migration evidence.
   // Ambiguity in pre-existing groups must not prevent library reads/writes.
   try{linkReviewed(row.id,legacyMembers.all(row.id).map(member=>member.item_id))}
   catch(error){
    if(!['INDEX_IDENTITY_LINK_CONFLICT','INDEX_IDENTITY_GROUP_MERGE_REVIEW_REQUIRED'].includes(error.code))throw error;
   }
  }
 }
 function unlinkReviewed(legacyId){
  const id=alias.get(legacyId)?.group_id;
  if(!id)return [];
  const legacyIds=aliasesFor.all(id).map(row=>row.legacy_group_id);
  removeGroup.run(id);
  removeAliases.run(id);
  return legacyIds;
 }
 function observe(id,destination,body,policy){
  const signature=observationRightsSignature(policy,body);
  if(!observationId(id)||!signature)throw fail();
  const previous=find.get(id);
  let idForPlace=previous?.place_id;
  // A changed branch/locality or disjoint primary names is ambiguous. Leave
  // the original opaque ID intact; never attach the new observation to it.
  if(!sameObservation(previous,destination,body,policy)){
   if(previous)detach.run(id);
   idForPlace=randomUUID();
   entity.run(idForPlace);
  }
  write.run(id,idForPlace,policy.id,signature,policy.until,
   locality(destination,body),JSON.stringify(labels(body)));
  return idForPlace;
 }
 function migrateKnownScope(policy,previous){
  // A stored, previously validated observation under the same base grant
  // can prove its scope against the current query rule. Without its page,
  // an old unscoped or changed-query fingerprint cannot prove continuity.
  for(const row of scopedRows.all(policy.id,previous)){
   const signature=observationRightsSignature(policy,JSON.parse(row.body));
   if(signature)upgradeScope.run(signature,policy.until,row.observation_id,previous);
  }
  // Leave opaque IDs intact; no source association survives unknown rights.
  revoke.run(policy.id,previous);
 }
 function pruneRights(now){
  // An elapsed authorization cannot be silently resurrected by a renewal.
  expire.run(now);
  for(const group of groups.all()){
   const p=policies.get(group.policy_id);
   if(!p||p.until<=now){
    revoke.run(group.policy_id,group.rights_signature);
   }else if(validRightsSignature(p,group.rights_signature)){
    renew.run(p.until,group.policy_id,group.rights_signature,p.until);
   }else if(group.rights_signature===legacyRightsSignature(p)||group.rights_signature.startsWith(scopePrefix(p))){
    migrateKnownScope(p,group.rights_signature);
   }else{
    revoke.run(group.policy_id,group.rights_signature);
   }
  }
 }
 function backfill(){
  // The index has already purged stale/unauthorized observations. No
  // historical body is retained or imported from elsewhere.
  for(const row of missing.all()){
   observe(row.id,row.destination,JSON.parse(row.body),policies.get(row.policy_id));
  }
 }
 function view(link){
  const groupId=reviewGroup(link);
  const base={placeId:link.place_id,observationId:link.observation_id,
   observationState:currentRow.get(link.observation_id)?'present':'refresh_required',
   identityBasis:'exact_source_continuity',branchIdentityVerified:false};
  // Historic reviewed continuity and a currently valid review are distinct.
  return groupId?{...base,canonicalPlaceId:groupId,identityBasis:'reviewed_branch_continuity',
   branchIdentityVerified:Boolean(liveReview.get(link.observation_id,groupId))}:base;
 }
 function byObservation(id){
  if(!observationId(id))throw fail();
  const link=find.get(id);
  return link?view(link):null;
 }
 function byPlace(id){
  if(!placeId(id))throw fail();
  if(!storedEntity.get(id))return null;
  // The durable ID survives a rights withdrawal or ambiguous re-assignment
  // with no source association. It contains no retrievable source content.
  const direct=linksForPlace.all(id),groupId=direct.length?reviewGroup(direct[0]):null;
  const shared=groupLinks.all(groupId??id);
  const observations=(shared.length?shared:direct).map(link=>view(link));
  return {placeId:id,observations,identityState:observations.length?'source_linked':'unlinked',
   ...(shared.length?{canonicalPlaceId:groupId??id}:{})};
 }
 return Object.freeze({observe,pruneRights,backfill,byObservation,byPlace,linkReviewed,backfillReviewed,unlinkReviewed});
}
