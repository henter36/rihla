// Optional, all-or-none support schema for the isolated traveler fixture.
// Staff directory identities are separate from traveler account IDs.
const fail=code=>Object.assign(Error(code),{code});
export const SUPPORT_ERASURE_TABLES=Object.freeze(['support_cases','support_audit','support_revocation_fallback','support_access_audit','support_repairs','support_repair_results']);
export function supportErasurePresent(db){
 const names=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name));
 const count=SUPPORT_ERASURE_TABLES.filter(name=>names.has(name)).length;
 if(count!==0&&count!==SUPPORT_ERASURE_TABLES.length){throw fail('PRIVACY_ERASURE_SUPPORT_SCHEMA_INCOMPLETE')}
 return count>0;
}
export function eraseSupportOwnerRows(db,ownerId){
 if(!supportErasurePresent(db)){return}
 // A staff identity is not a traveler identity. Refuse the unsupported
 // dual-role case rather than changing another traveler's assignment.
 if(db.prepare('SELECT 1 FROM support_cases WHERE staff_id=? AND owner_id<>?').get(ownerId,ownerId)||
    db.prepare('SELECT 1 FROM support_repairs r JOIN support_cases c ON c.id=r.case_id WHERE r.staff_id=? AND c.owner_id<>?').get(ownerId,ownerId)){
  throw fail('PRIVACY_ERASURE_DUAL_ROLE_UNSUPPORTED');
 }
 const cases='SELECT id FROM support_cases WHERE owner_id=?';
 const trips='SELECT id FROM owned_trips WHERE owner_id=?';
 db.prepare('DELETE FROM support_repair_results WHERE repair_id IN (SELECT id FROM support_repairs WHERE case_id IN ('+cases+')) OR actor_id=?').run(ownerId,ownerId);
 db.prepare('DELETE FROM support_repairs WHERE case_id IN ('+cases+')').run(ownerId);
 db.prepare('DELETE FROM support_revocation_fallback WHERE case_id IN ('+cases+') OR actor_id=?').run(ownerId,ownerId);
 db.prepare('DELETE FROM support_audit WHERE case_id IN ('+cases+') OR actor_id=?').run(ownerId,ownerId);
 db.prepare('DELETE FROM support_access_audit WHERE case_id IN ('+cases+') OR trip_id IN ('+trips+') OR actor_id=?').run(ownerId,ownerId,ownerId);
 db.prepare('DELETE FROM support_cases WHERE owner_id=?').run(ownerId);
}
export function supportErasureOwnerIds(db){
 if(!supportErasurePresent(db)){return []}
 return db.prepare(`SELECT owner_id AS id FROM support_cases
 UNION SELECT actor_id FROM support_access_audit WHERE actor_id IS NOT NULL
 UNION SELECT actor_id FROM support_audit
 UNION SELECT actor_id FROM support_revocation_fallback
 UNION SELECT actor_id FROM support_repair_results`).all().map(row=>row.id);
}
