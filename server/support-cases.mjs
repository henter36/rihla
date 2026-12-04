// #19: durable support case registry on the owner-scoped SQLite database.
// Principal and staff directory MUST come from trusted server authentication.
// No HTTP endpoint, proactive access, or schedule content is exposed here.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {SUPPORT_MAX_DURATION_MS} from './schedule-access.mjs';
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
    audit(caseId,principal.id,action==='close'?'closed':'revoked',n);
    return view(get(caseId));
   });
  },
  history(principal,caseId){
   if(!id(caseId))return [];
   const r=get(caseId);
   if(!r||!(role(principal,'traveler')&&principal.id===r.owner_id||role(principal,'support_audit')))return [];
   return db.prepare('SELECT actor_id AS actorId,action,at FROM support_audit WHERE case_id=? ORDER BY seq LIMIT 500').all(caseId);
  },
  close:()=>db.close()
 });
}
