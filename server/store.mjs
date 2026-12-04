import {DatabaseSync} from 'node:sqlite';
import {makeTripRecord,readTripRecord,projectTrip,appendTripNote} from './trip-model.mjs';
const fail=code=>Object.assign(Error(code),{code});
export function openStore(path){
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS trips(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE, base_revision INTEGER NOT NULL, body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS research_sources(destination TEXT NOT NULL,url TEXT NOT NULL,title TEXT NOT NULL,last_seen TEXT NOT NULL,PRIMARY KEY(destination,url));');
  // Atomic in-place migration: retain core objects and original IDs exactly.
  db.exec('BEGIN IMMEDIATE');
  try{
   for(const row of db.prepare('SELECT id,revision,body FROM trips').iterate()){
    const raw=JSON.parse(row.body),record=readTripRecord(raw);
    if(record.trip.id!==row.id||record.trip.revision!==row.revision)throw fail('TRIP_RECORD_MISMATCH');
    if(!Object.hasOwn(raw,'schemaVersion'))db.prepare('UPDATE trips SET body=? WHERE id=?').run(JSON.stringify(record),row.id);
   }
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
 }catch(e){db.close();throw e}
 const getRecord=id=>{const row=db.prepare('SELECT id,revision,body FROM trips WHERE id=?').get(id);if(!row)return null;const r=readTripRecord(JSON.parse(row.body));if(r.trip.id!==row.id||r.trip.revision!==row.revision)throw fail('TRIP_RECORD_MISMATCH');return r};
 const write=(record,rev)=>db.prepare('UPDATE trips SET revision=?,body=? WHERE id=? AND revision=?').run(record.trip.revision,JSON.stringify(record),record.trip.id,rev).changes===1;
 return {
  get:id=>getRecord(id)?.trip??null,
  getModel:id=>{const r=getRecord(id);return r?projectTrip(r):null},
  list:()=>db.prepare('SELECT id FROM trips ORDER BY rowid DESC').all().map(x=>getRecord(x.id).trip),
  create:t=>db.prepare('INSERT INTO trips VALUES(?,?,?)').run(t.id,t.revision,JSON.stringify(makeTripRecord(t))),
  save:(t,rev)=>{
   const r=getRecord(t.id);
   if(!r||r.trip.revision!==rev||t.revision!==rev+1)return false;
   return write(makeTripRecord(t,r.notes),rev);
  },
  saveRouteReviewed:(t,rev,choices)=>{const r=getRecord(t.id);if(!r||r.trip.revision!==rev||t.revision!==rev+1)return false;return write(makeTripRecord(t,r.notes,choices),rev)},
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
