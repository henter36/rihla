// Only user-confirmed Place IDs, keyed by exact private trip station.
// No provider names, addresses, coordinates, responses or cross-trip matching.
import {projectTrip} from './trip-model.mjs';
const fail=code=>Object.assign(Error(code),{code});
const validPlaceId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
export function initializeConfirmedPlaces(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_confirmed_places(
 owner_id TEXT NOT NULL,trip_id TEXT NOT NULL,day_id TEXT NOT NULL,stop_id TEXT NOT NULL,
 date TEXT NOT NULL,zone TEXT NOT NULL,label TEXT NOT NULL,place_id TEXT NOT NULL,saved_at INTEGER NOT NULL,
 PRIMARY KEY(owner_id,trip_id,day_id,stop_id),
 FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id) ON DELETE CASCADE
 );`);
}
function key(dayId,stopId){return JSON.stringify([dayId,stopId])}
function stations(trip){
 const rows=new Map();
 for(const day of projectTrip(trip).days){
  const stops=[{id:'$start',label:day.startPlace},...day.items.filter(i=>i.kind==='activity'||i.kind==='booking').map(i=>({id:i.id,label:i.place})),{id:'$end',label:day.endPlace}];
  for(const stop of stops){rows.set(key(day.id,stop.id),{dayId:day.id,stopId:stop.id,date:day.date,zone:day.zone,label:stop.label})}
 }
 return rows;
}
function matches(row,station){
 return station&&row.date===station.date&&row.zone===station.zone&&row.label===station.label;
}
function validatedRows(trip,affected,rows){
 if(!Array.isArray(affected)||!affected.length||new Set(affected).size!==affected.length||affected.some(id=>!trip.days.some(d=>d.id===id))||!Array.isArray(rows)||rows.length>2000){throw fail('CONFIRMED_PLACE_SCOPE_INVALID')}
 const available=stations(trip),seen=new Set(),valid=[];
 for(const row of rows){
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==4||!affected.includes(row.dayId)||!validPlaceId(row.placeId)){throw fail('CONFIRMED_PLACE_INVALID')}
  const id=key(row.dayId,row.stopId),station=available.get(id);
  if(!station||station.label!==row.label||seen.has(id)){throw fail('CONFIRMED_PLACE_INVALID')}
  seen.add(id);
  valid.push({...station,placeId:row.placeId});
 }
 return valid;
}
export function confirmedPlacesAccess(db,ownerId,{clock=Date.now}={}){
 const read=db.prepare('SELECT day_id,stop_id,date,zone,label,place_id,saved_at FROM owned_confirmed_places WHERE owner_id=? AND trip_id=? ORDER BY day_id,stop_id');
 const removeStation=db.prepare('DELETE FROM owned_confirmed_places WHERE owner_id=? AND trip_id=? AND day_id=? AND stop_id=?');
 const removeDay=db.prepare('DELETE FROM owned_confirmed_places WHERE owner_id=? AND trip_id=? AND day_id=?');
 const forget=db.prepare('DELETE FROM owned_confirmed_places WHERE owner_id=? AND trip_id=? AND day_id=? AND stop_id=? AND place_id=? AND saved_at=? AND EXISTS (SELECT 1 FROM owned_trips WHERE owner_id=? AND id=? AND revision=?)');
 const insert=db.prepare('INSERT INTO owned_confirmed_places(owner_id,trip_id,day_id,stop_id,date,zone,label,place_id,saved_at) VALUES(?,?,?,?,?,?,?,?,?)');
 return Object.freeze({
  list(trip){
   const available=stations(trip);
   return read.all(ownerId,trip.id).filter(r=>matches(r,available.get(key(r.day_id,r.stop_id)))).map(r=>({dayId:r.day_id,stopId:r.stop_id,label:r.label,placeId:r.place_id,savedAt:new Date(r.saved_at).toISOString()}));
  },
  // Remove obsolete identities in the same transaction as every trip write.
  // A rename followed by restoring the old label must not revive an ID.
  prune(trip){
   const available=stations(trip);
   for(const row of read.all(ownerId,trip.id)){
    if(!matches(row,available.get(key(row.day_id,row.stop_id)))){removeStation.run(ownerId,trip.id,row.day_id,row.stop_id)}
   }
  },
  // A delayed rejection must not remove a newer approval or another station.
  forgetObsolete(tripId,revision,expected){
   if(!expected||typeof expected.dayId!=='string'||typeof expected.stopId!=='string'||!validPlaceId(expected.placeId)||typeof expected.savedAt!=='string'){throw fail('CONFIRMED_PLACE_INVALID')}
   const at=Date.parse(expected.savedAt);
   if(!Number.isSafeInteger(at)||!Number.isSafeInteger(revision)||revision<1){throw fail('CONFIRMED_PLACE_INVALID')}
   return forget.run(ownerId,tripId,expected.dayId,expected.stopId,expected.placeId,at,ownerId,tripId,revision).changes===1;
  },
  // Caller holds the same write transaction as the successful schedule CAS.
  replaceApproved(trip,affected,rows){
   const validated=validatedRows(trip,affected,rows),at=clock();
   if(!Number.isSafeInteger(at)||at<0||at>8640000000000000){throw fail('CONFIRMED_PLACE_CLOCK_INVALID')}
   for(const id of affected){removeDay.run(ownerId,trip.id,id)}
   for(const row of validated){insert.run(ownerId,trip.id,row.dayId,row.stopId,row.date,row.zone,row.label,row.placeId,at)}
  }
 });
}
