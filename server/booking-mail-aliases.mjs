// Trusted forwarding-address registry. No SMTP, webhook, DNS or provider
// account is configured by this module. Never expose recipient resolution
// through a traveler route, and never treat a recipient as sender proof.
import {randomBytes} from 'node:crypto';
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const token=x=>typeof x==='string'&&/^[a-f0-9]{48}$/.test(x);
const owner=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const validTrip=x=>typeof x==='string'&&x.length>0&&x.length<=200&&!/[\x00-\x1f\x7f]/.test(x);
function checkedDomain(value){
 if(typeof value!=='string'||value.length>190||value!==value.toLowerCase()||!value.includes('.')||!value.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))){throw fail('BOOKING_MAIL_DOMAIN_INVALID',500)}
 return value;
}
function checkedTime(clock){
 const at=clock();
 if(!Number.isSafeInteger(at)||at<0||at>8640000000000000){throw fail('BOOKING_MAIL_CLOCK_INVALID',500)}
 return at;
}
export function initializeBookingMailAliases(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_booking_mail_aliases(
 owner_id TEXT NOT NULL,scope_key TEXT NOT NULL,trip_id TEXT,
 local_part TEXT NOT NULL UNIQUE,domain TEXT NOT NULL,created_at INTEGER NOT NULL,
 PRIMARY KEY(owner_id,scope_key),
 CHECK((scope_key='' AND trip_id IS NULL) OR (scope_key<>'' AND scope_key=trip_id)),
 FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id) ON DELETE CASCADE);`);
}
function scope(tripId){
 if(tripId===null){return ''}
 if(!validTrip(tripId)){throw fail('BOOKING_MAIL_SCOPE_INVALID',400)}
 return tripId;
}
function view(row){
 return row?{tripId:row.trip_id,address:row.local_part+'@'+row.domain,createdAt:new Date(row.created_at).toISOString()}:null;
}
export function bookingMailAliasesAccess(db,ownerId,{clock=Date.now}={}){
 if(!owner(ownerId)){throw fail('BOOKING_MAIL_OWNER_REQUIRED',403)}
 const get=db.prepare('SELECT * FROM owned_booking_mail_aliases WHERE owner_id=? AND scope_key=?');
 const trip=db.prepare('SELECT 1 FROM owned_trips WHERE owner_id=? AND id=?');
 const put=db.prepare(`INSERT INTO owned_booking_mail_aliases(owner_id,scope_key,trip_id,local_part,domain,created_at) VALUES(?,?,?,?,?,?)
 ON CONFLICT(owner_id,scope_key) DO UPDATE SET local_part=excluded.local_part,domain=excluded.domain,created_at=excluded.created_at`);
 const del=db.prepare('DELETE FROM owned_booking_mail_aliases WHERE owner_id=? AND scope_key=?');
 function checkedScope(tripId){
  const key=scope(tripId);
  if(tripId!==null&&!trip.get(ownerId,tripId)){throw fail('BOOKING_MAIL_TRIP_NOT_FOUND',404)}
  return key;
 }
 return Object.freeze({
  readBookingMailAlias(tripId=null){return view(get.get(ownerId,checkedScope(tripId)))},
  issueBookingMailAlias(tripId,domain){
   const d=checkedDomain(domain);
   db.exec('BEGIN IMMEDIATE');
   try{
    const key=checkedScope(tripId),localPart=randomBytes(24).toString('hex'),at=checkedTime(clock);
    put.run(ownerId,key,tripId,localPart,d,at);
    const row=view(get.get(ownerId,key));
    db.exec('COMMIT');return row;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  disableBookingMailAlias(tripId=null){return del.run(ownerId,checkedScope(tripId)).changes===1},
  // Metadata for the account export. The routing capability itself is
  // intentionally not included in downloadable snapshots.
  bookingMailAliasMetadata(){return db.prepare('SELECT trip_id,domain,created_at FROM owned_booking_mail_aliases WHERE owner_id=? ORDER BY scope_key').all(ownerId).map(row=>({tripId:row.trip_id,domain:row.domain,createdAt:new Date(row.created_at).toISOString()}))}
 });
}
// Only the trusted receiving adapter may call this with the authenticated
// envelope recipient. Caller must separately validate provider authenticity,
// spam limits and sender policy before processing any message content.
export function resolveBookingMailRecipient(db,recipient,domain){
 const d=checkedDomain(domain);
 if(typeof recipient!=='string'||recipient.length>254){return null}
 const parts=recipient.split('@');
 if(parts.length!==2||parts[1].toLowerCase()!==d||!token(parts[0])){return null}
 const row=db.prepare(`SELECT a.owner_id,a.trip_id FROM owned_booking_mail_aliases a
 JOIN session_accounts s ON s.id=a.owner_id AND s.enabled=1
 WHERE a.local_part=? AND a.domain=? AND (a.trip_id IS NULL OR EXISTS(SELECT 1 FROM owned_trips t WHERE t.owner_id=a.owner_id AND t.id=a.trip_id))`).get(parts[0],d);
 return row?{ownerId:row.owner_id,tripId:row.trip_id}:null;
}
