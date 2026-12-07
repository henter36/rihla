import {preferencesAccess} from './traveler-preferences.mjs';
import {initializeWishlists,wishlistAccess} from './wishlist.mjs';
import {DatabaseSync} from 'node:sqlite';
import {makeTripRecord,readTripRecord,projectTrip,appendTripNote} from './trip-model.mjs';
const fail=code=>Object.assign(Error(code),{code});
export function openStore(path){
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
  try{
  // The legacy shared-token store must never initialize an owned database.
  if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('owned_trips','owned_proposals','owned_attempts','owned_sources','owned_preferences')").get())throw fail('LEGACY_STORE_OWNED_DATABASE_FORBIDDEN');
  db.exec('CREATE TABLE IF NOT EXISTS trips(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, base_revision INTEGER NOT NULL, body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS research_sources(destination TEXT NOT NULL,url TEXT NOT NULL,title TEXT NOT NULL,last_seen TEXT NOT NULL,PRIMARY KEY(destination,url)); CREATE TABLE IF NOT EXISTS generation_attempts(id TEXT PRIMARY KEY,created_at INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN (\'started\',\'draft_ready\',\'blocked\',\'saved\')));');
  db.exec('CREATE TABLE IF NOT EXISTS traveler_preferences(owner_id TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1), body TEXT NOT NULL);');
  initializeWishlists(db,false);
  // Atomic in-place migration: retain core objects and original IDs exactly.
   for(const row of db.prepare('SELECT id,revision,body FROM trips').iterate()){
    const raw=JSON.parse(row.body),record=readTripRecord(raw);
    if(record.trip.id!==row.id||record.trip.revision!==row.revision)throw fail('TRIP_RECORD_MISMATCH');
    if(!Object.hasOwn(raw,'schemaVersion'))db.prepare('UPDATE trips SET body=? WHERE id=?').run(JSON.stringify(record),row.id);
   }
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
 }catch(e){db.close();throw e}
 const getRecord=id=>{
  const row=db.prepare('SELECT id,revision,body FROM trips WHERE id=?').get(id);
  if(!row){
   return null;
  }
  const r=readTripRecord(JSON.parse(row.body));
  if(r.trip.id!==row.id||r.trip.revision!==row.revision){
   throw fail('TRIP_RECORD_MISMATCH');
  }
  return r;
 };
 const write=(record,rev)=>db.prepare('UPDATE trips SET revision=?,body=? WHERE id=? AND revision=?').run(record.trip.revision,JSON.stringify(record),record.trip.id,rev).changes===1;
 return {
  ...preferencesAccess(db,'local-development',false),
  ...wishlistAccess(db,'local-development',{owned:false}),
  claimGeneration:(id,at)=>{
   // Bounded durable IDs; no silent eviction that would permit paid replay.
   db.exec('BEGIN IMMEDIATE');
   try{
    const count=Number(db.prepare('SELECT COUNT(*) AS n FROM generation_attempts').get().n);
    if(count>=10000)throw fail('GENERATION_LEDGER_CAPACITY');
    const r=db.prepare("INSERT INTO generation_attempts VALUES(?,?,'started') ON CONFLICT(id) DO NOTHING").run(id,at);
    db.exec('COMMIT');return r.changes===1;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  finishGeneration:(id,status)=>{
   if(!['draft_ready','blocked'].includes(status)||db.prepare("UPDATE generation_attempts SET status=? WHERE id=? AND status='started'").run(status,id).changes!==1)throw fail('GENERATION_LEDGER_CONFLICT');
  },
  createGeneratedTrip:(requestId,t,rev,choices)=>{
   if(!Number.isSafeInteger(rev)||rev<1||t.revision!==rev+1)return false;
   db.exec('BEGIN IMMEDIATE');
   try{
    if(db.prepare("UPDATE generation_attempts SET status='saved' WHERE id=? AND status='draft_ready'").run(requestId).changes!==1){db.exec('ROLLBACK');return false}
    db.prepare('INSERT INTO trips VALUES(?,?,?)').run(t.id,t.revision,JSON.stringify(makeTripRecord(t,[],choices)));
    db.exec('COMMIT');return true;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  listTransportChoices:id=>getRecord(id)?.transportChoices??[],
  get:id=>getRecord(id)?.trip??null,
  getModel:id=>{const r=getRecord(id);return r?projectTrip(r):null},
  list:()=>db.prepare('SELECT id FROM trips ORDER BY rowid DESC').all().map(x=>getRecord(x.id).trip),
  create:t=>db.prepare('INSERT INTO trips VALUES(?,?,?)').run(t.id,t.revision,JSON.stringify(makeTripRecord(t))),
  save:(t,rev)=>{
   const r=getRecord(t.id);
   if(!r||r.trip.revision!==rev||t.revision!==rev+1)return false;
   return write(makeTripRecord(t,r.notes),rev);
  },
  saveRouteReviewed:(t,rev,choices,proposalId,affected)=>{
   const r=getRecord(t.id);
   if(!r||r.trip.revision!==rev||t.revision!==rev+1){
    return false;
   }
   const retained=affected===undefined?[]:(r.transportChoices??[]).filter(c=>!affected.includes(c.dayId));
   return write(makeTripRecord(t,r.notes,[...retained,...choices]),rev);
  },
  saveActiveReviewed:(t,rev,dayId,choices)=>{
   const r=getRecord(t.id);if(!r||r.trip.revision!==rev||t.revision!==rev+1)return false;
   const retained=(r.transportChoices??[]).filter(c=>c.dayId!==dayId);
   return write(makeTripRecord(t,r.notes,[...retained,...choices]),rev);
  },
  addNote:(id,input,noteId)=>{
   const r=getRecord(id);if(!r)throw fail('TRIP_NOT_FOUND');
   const next=appendTripNote(r,input,noteId);
   if(!write(next,r.trip.revision))throw fail('TRIP_REVISION_CONFLICT');
   return {trip:next.trip,model:projectTrip(next)};
  },
  putProposal:(id,t,p)=>db.prepare('INSERT INTO proposals VALUES(?,?,?,?)').run(id,t.id,t.revision,JSON.stringify(p)),
  getProposal:(id,tid)=>{const row=db.prepare('SELECT body FROM proposals WHERE id=? AND trip_id=?').get(id,tid);return row?JSON.parse(row.body):null},
  rememberSources:(destination,sources,at)=>{const put=db.prepare('INSERT INTO research_sources VALUES(?,?,?,?) ON CONFLICT(destination,url) DO UPDATE SET title=excluded.title,last_seen=excluded.last_seen');for(const s of sources)put.run(destination,s.url,s.title??'',at)},
  listSources:destination=>db.prepare('SELECT url,title,last_seen FROM research_sources WHERE destination=? ORDER BY last_seen DESC,url LIMIT 100').all(destination),
  close:()=>db.close()
 };
}
