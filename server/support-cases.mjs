// #19: durable support case registry on the owner-scoped SQLite database.
// Principal and staff directory MUST come from trusted server authentication.
// No public HTTP endpoint or proactive access. Schedule reads are restricted and audited.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {SUPPORT_MAX_DURATION_MS,authorizeSchedule} from './schedule-access.mjs';
import {readTripRecord,projectTrip} from './trip-model.mjs';
const fail=code=>Object.assign(Error(code),{code});
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const role=(p,r)=>id(p?.id)&&Array.isArray(p.roles)&&p.roles.includes(r);
const categories=new Set(['generation','schedule','route','booking_status','technical','other']);
const priorities=new Set(['normal','high']);
const time=x=>Number.isSafeInteger(x)&&x>=0;
const view=r=>r?{id:r.id,tripId:r.trip_id,ownerId:r.owner_id,staffId:r.staff_id,
 category:r.category,priority:r.priority,status:r.status,issuedAt:r.issued_at,
 expiresAt:r.expires_at,scopes:r.propose?['read_schedule','propose_schedule']:['read_schedule'],
 basis:'traveler_request',grantedBy:r.owner_id}:null;

export function openSupportCases(path,{clock=Date.now,lookupStaff}={}){
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
  try{
   if(!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='owned_trips'").get()||
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='trips'").get())throw fail('SUPPORT_OWNED_DATABASE_REQUIRED');
   db.exec(`
    CREATE TABLE IF NOT EXISTS support_cases(
      id TEXT PRIMARY KEY NOT NULL,trip_id TEXT NOT NULL,owner_id TEXT NOT NULL,staff_id TEXT,
      category TEXT NOT NULL,priority TEXT NOT NULL CHECK(priority IN ('normal','high')),
      status TEXT NOT NULL CHECK(status IN ('pending','active','closed','revoked','expired')),
      issued_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,propose INTEGER NOT NULL CHECK(propose IN (0,1)),
      FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id));
    CREATE INDEX IF NOT EXISTS support_cases_owner ON support_cases(owner_id);
    CREATE INDEX IF NOT EXISTS support_cases_staff ON support_cases(staff_id,status);
    CREATE TABLE IF NOT EXISTS support_audit(
      seq INTEGER PRIMARY KEY,case_id TEXT NOT NULL,actor_id TEXT NOT NULL,action TEXT NOT NULL,at INTEGER NOT NULL,
      FOREIGN KEY(case_id) REFERENCES support_cases(id));
    CREATE TABLE IF NOT EXISTS support_revocation_fallback(
      case_id TEXT PRIMARY KEY NOT NULL REFERENCES support_cases(id),actor_id TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS support_access_audit(
      seq INTEGER PRIMARY KEY,case_id TEXT,actor_id TEXT,trip_id TEXT,action TEXT NOT NULL,
      outcome TEXT NOT NULL CHECK(outcome IN ('allowed','denied')),reason TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS support_access_case ON support_access_audit(case_id,seq);
   `);
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
 }catch(e){db.close();throw e}
 const now=()=>{const n=clock();if(!time(n))throw fail('SUPPORT_CLOCK_INVALID');return n};
 const get=caseId=>db.prepare('SELECT * FROM support_cases WHERE id=?').get(caseId);
 const audit=(caseId,actorId,action,n)=>{
  db.prepare('INSERT INTO support_audit(case_id,actor_id,action,at) VALUES(?,?,?,?)').run(caseId,actorId,action,n);
 };
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}};
 const visible=(p,r)=>r&&(role(p,'traveler')&&r.owner_id===p.id||role(p,'support')&&r.staff_id===p.id||role(p,'support_dispatch'));
 // Expiry is evaluated even if a scheduled cleanup has not run.
 const effective=(r,n)=>r&&['pending','active'].includes(r.status)&&r.expires_at<=n?{...r,status:'expired'}:r;
 return Object.freeze({
  request(principal,{tripId,category,allowProposal=false,duration=SUPPORT_MAX_DURATION_MS}={}){
   if(!role(principal,'traveler'))throw fail('SUPPORT_FORBIDDEN');
   if(!id(tripId)||!categories.has(category)||typeof allowProposal!=='boolean'||!Number.isSafeInteger(duration)||duration<=0||duration>SUPPORT_MAX_DURATION_MS)throw fail('SUPPORT_INPUT_INVALID');
   const n=now(),expires=n+duration;if(!time(expires))throw fail('SUPPORT_CLOCK_INVALID');
   return tx(()=>{
    if(!db.prepare('SELECT 1 FROM owned_trips WHERE id=? AND owner_id=?').get(tripId,principal.id))throw fail('SUPPORT_TRIP_NOT_FOUND');
    if(db.prepare("SELECT 1 FROM support_cases WHERE owner_id=? AND trip_id=? AND status IN ('pending','active') AND expires_at>?").get(principal.id,tripId,n))throw fail('SUPPORT_CASE_ALREADY_OPEN');
    const caseId=randomUUID();
    db.prepare("INSERT INTO support_cases VALUES(?,?,?,NULL,?,'normal','pending',?,?,?)").run(caseId,tripId,principal.id,category,n,expires,allowProposal?1:0);
    audit(caseId,principal.id,'requested',n);return view(get(caseId));
   });
  },
  assign(principal,caseId,staffId,{priority='normal'}={}){
   if(!role(principal,'support_dispatch'))throw fail('SUPPORT_FORBIDDEN');
   if(!id(caseId)||!id(staffId)||!priorities.has(priority))throw fail('SUPPORT_INPUT_INVALID');
   // Directory is an injected trusted synchronous server adapter, not client roles.
   const staff=typeof lookupStaff==='function'?lookupStaff(staffId):null;
   if(staff?.id!==staffId||!role(staff,'support')||staff.enabled!==true)throw fail('SUPPORT_STAFF_INVALID');
   const n=now();
   return tx(()=>{
    const r=effective(get(caseId),n);
    if(!r||r.status!=='pending'||staffId===r.owner_id)throw fail('SUPPORT_CASE_NOT_ASSIGNABLE');
    db.prepare("UPDATE support_cases SET staff_id=?,priority=?,status='active' WHERE id=?").run(staffId,priority,caseId);
    audit(caseId,principal.id,'assigned',n);return view(get(caseId));
   });
  },
  get(principal,caseId){
   if(!id(caseId))return null;
   const r=effective(get(caseId),now());return visible(principal,r)?view(r):null;
  },
  list(principal){
   const n=now();
   if(!id(principal?.id))return [];
   const rows=role(principal,'support_dispatch')?db.prepare('SELECT * FROM support_cases ORDER BY issued_at DESC,id LIMIT 200').all():
    role(principal,'traveler')&&role(principal,'support')?db.prepare('SELECT * FROM support_cases WHERE owner_id=? OR staff_id=? ORDER BY issued_at DESC,id LIMIT 200').all(principal.id,principal.id):
    role(principal,'traveler')?db.prepare('SELECT * FROM support_cases WHERE owner_id=? ORDER BY issued_at DESC,id LIMIT 200').all(principal.id):
    role(principal,'support')?db.prepare('SELECT * FROM support_cases WHERE staff_id=? ORDER BY issued_at DESC,id LIMIT 200').all(principal.id):[];
   return rows.map(r=>view(effective(r,n)));
  },
  end(principal,caseId,action){
   if(!id(caseId)||!['close','revoke'].includes(action))throw fail('SUPPORT_INPUT_INVALID');
   const n=now();
   return tx(()=>{
    const r=effective(get(caseId),n);
    const owner=r&&role(principal,'traveler')&&r.owner_id===principal.id;
    const staff=r&&role(principal,'support')&&r.staff_id===principal.id;
    if(!r||!(owner||action==='close'&&staff))throw fail('SUPPORT_FORBIDDEN');
    if(!['pending','active'].includes(r.status))throw fail('SUPPORT_CASE_INACTIVE');
    db.prepare('UPDATE support_cases SET status=? WHERE id=?').run(action==='close'?'closed':'revoked',caseId);
    let auditStatus='recorded';
    try{audit(caseId,principal.id,action==='close'?'closed':'revoked',n)}
    catch(e){
     if(action!=='revoke')throw e;
     // A traveler revocation must not be undone merely because the primary
     // audit insert fails. Record the exceptional event separately.
     db.prepare('INSERT INTO support_revocation_fallback VALUES(?,?,?)').run(caseId,principal.id,n);
     auditStatus='fallback_recorded';
    }
    return {...view(get(caseId)),auditStatus};
   });
  },
  readSchedule(principal,caseId){
   if(!id(principal?.id)||!id(caseId))throw fail('SUPPORT_FORBIDDEN');
   const n=now();
   const result=tx(()=>{
    const r=effective(get(caseId),n);
    // Resolve current staff status on every read, not from a cached grant or
    // caller-supplied role. Do not let the owner shortcut authorize this route.
    const staff=typeof lookupStaff==='function'?lookupStaff(principal.id):null;
    const activeStaff=role(principal,'support')&&staff?.id===principal.id&&staff.enabled===true&&role(staff,'support');
    const actor={id:principal.id,roles:activeStaff?['support']:[]};
    const writeAudit=e=>{
     db.prepare('INSERT INTO support_access_audit(case_id,actor_id,trip_id,action,outcome,reason,at) VALUES(?,?,?,?,?,?,?)')
      .run(caseId,principal.id,e.tripId,e.action,e.outcome,e.reason,n);
     return true;
    };
    // Unknown case and wrong role are denied without loading trip content.
    const grant=view(r),trip=r?{id:r.trip_id,ownerId:r.owner_id}:null;
    if(!r||!activeStaff){
     writeAudit({tripId:r?.trip_id??null,action:'read_schedule',outcome:'denied',reason:!r?'case_unavailable':'role_required'});
     return {denied:true};
    }
    const decision=authorizeSchedule({principal:actor,trip,grant,action:'read_schedule',now:n,writeAudit});
    if(!decision.allowed){
     if(decision.reason==='audit_unavailable')throw fail('SUPPORT_AUDIT_UNAVAILABLE');
     return {denied:true};
    }
    const row=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?').get(r.owner_id,r.trip_id);
    if(!row)throw fail('SUPPORT_TRIP_NOT_FOUND');
    const record=readTripRecord(JSON.parse(row.body));
    if(record.trip.id!==row.id||record.trip.revision!==row.revision)throw fail('TRIP_RECORD_MISMATCH');
    const model=projectTrip(record);
    // Strict allowlist. Schedule titles are user-entered and may themselves
    // contain personal text; the grant must explicitly cover schedule content.
    // Exclude raw place strings (may be private addresses), notes, booking
    // references, origin/destination addresses, raw routes and source payloads.
    const days=model.days.map((d,dayIndex)=>{
     const dayId='day-'+(dayIndex+1),items=d.items.filter(i=>i.kind!=='note');
     const aliases=new Map(items.map((i,index)=>[i.id,dayId+'-item-'+(index+1)]));
     const alias=x=>x==='$start'?dayId+'-start':x==='$end'?dayId+'-end':aliases.get(x)??null;
     return {id:dayId,date:d.date,zone:d.zone,start:d.start,end:d.end,mode:d.mode,
      items:items.map(i=>i.kind==='transition'?
       {id:alias(i.id),kind:i.kind,fromItemId:alias(i.fromItemId),toItemId:alias(i.toItemId),mode:i.mode,earliestDeparture:i.earliestDeparture,arrivalDeadline:i.arrivalDeadline,status:i.status,verified:i.verified}:
       {id:alias(i.id),kind:i.kind,title:i.title,start:i.start,duration:i.duration,earliest:i.earliest,latest:i.latest,protected:i.protected,completed:i.completed,fixed:i.fixed,status:i.status,availabilityConfirmed:i.availabilityConfirmed})};
    });
    return {caseId,tripId:model.id,revision:model.revision,days,readOnly:true,placesRedacted:true};
   });
   // Throw only AFTER the denial audit has committed.
   if(result.denied)throw fail('SUPPORT_FORBIDDEN');
   return result;
  },
  accessHistory(principal,caseId){
   if(!id(caseId))return [];
   const r=get(caseId);
   const owner=r&&role(principal,'traveler')&&principal.id===r.owner_id;
   if(!owner&&!role(principal,'support_audit'))return [];
   return db.prepare('SELECT actor_id AS actorId,action,outcome,reason,at FROM support_access_audit WHERE case_id=? AND (?=0 OR outcome=\'allowed\') ORDER BY seq DESC LIMIT 500').all(caseId,owner&&!role(principal,'support_audit')?1:0);
  },
  history(principal,caseId){
   if(!id(caseId))return [];
   const r=get(caseId);
   if(!r||!(role(principal,'traveler')&&principal.id===r.owner_id||role(principal,'support_audit')))return [];
   return db.prepare("SELECT actor_id AS actorId,action,at FROM (SELECT actor_id,action,at,seq FROM support_audit WHERE case_id=? UNION ALL SELECT actor_id,'revoked',at,9223372036854775807 FROM support_revocation_fallback WHERE case_id=?) ORDER BY seq LIMIT 500").all(caseId,caseId);
  },
  close:()=>db.close()
 });
}
