// #5: stable, opaque venue identity inside the existing public index DB.
// A source observation is not a place identity. This first slice keeps
// exact-source continuity only; reviewed cross-source groups remain separate.
import {createHash,randomUUID} from 'node:crypto';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const norm=value=>value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const fail=()=>Object.assign(new Error('INDEX_PLACE_IDENTITY_INPUT_INVALID'),{code:'INDEX_PLACE_IDENTITY_INPUT_INVALID'});
const observationId=value=>typeof value==='string'&&/^venue:[a-f0-9]{64}$/.test(value);
const placeId=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);

// Retain only the minimum alias evidence while storage permission remains
// continuously valid. Freshness and outbound search permission are not rights.
function rightsSignature(policy){
 return hash([policy.id,policy.host,policy.pathPrefix,policy.permission,policy.permissionBasis]);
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
 return link&&link.rights_signature===rightsSignature(policy)&&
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
 function observe(id,destination,body,policy){
  if(!observationId(id))throw fail();
  const previous=find.get(id);
  let idForPlace=previous?.place_id;
  // A changed branch/locality or disjoint primary names is ambiguous. Leave
  // the original opaque ID intact; never attach the new observation to it.
  if(!sameObservation(previous,destination,body,policy)){
   idForPlace=randomUUID();
   entity.run(idForPlace);
  }
  write.run(id,idForPlace,policy.id,rightsSignature(policy),policy.until,
   locality(destination,body),JSON.stringify(labels(body)));
  return idForPlace;
 }
 function pruneRights(now){
  // An elapsed authorization cannot be silently resurrected by a renewal.
  expire.run(now);
  for(const group of groups.all()){
   const p=policies.get(group.policy_id);
   if(!p||p.until<=now||rightsSignature(p)!==group.rights_signature){
    revoke.run(group.policy_id,group.rights_signature);
   }else{
    renew.run(p.until,group.policy_id,group.rights_signature,p.until);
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
  return {placeId:link.place_id,observationId:link.observation_id,
   observationState:currentRow.get(link.observation_id)?'present':'refresh_required',
   identityBasis:'exact_source_continuity',branchIdentityVerified:false};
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
  const observations=linksForPlace.all(id).map(link=>view(link));
  return {placeId:id,observations,identityState:observations.length?'source_linked':'unlinked'};
 }
 return Object.freeze({observe,pruneRights,backfill,byObservation,byPlace});
}
