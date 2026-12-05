// Durable owner-scoped privacy request intake. No document contents or secrets.
// Scheduling is a receipt only; the separate deletion runner performs erasure.
import {randomUUID} from 'node:crypto';
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const kinds=new Set(['export','delete']);
const validOwner=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
export const PRIVACY_GRACE_MS=7*24*60*60*1000;
const MAX_TIME=8640000000000000;
const tableSql=`CREATE TABLE IF NOT EXISTS owned_privacy_requests(
 id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('export','delete')),
 status TEXT NOT NULL CHECK(status IN ('received','in_progress','completed','rejected','cancelled')),
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL CHECK(updated_at>=created_at));`;
export function initializePrivacyRequests(db){
 db.exec('SAVEPOINT privacy_schema');
 try{
  const prior=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='owned_privacy_requests'").get();
  if(prior&&!prior.sql.includes("'cancelled'")){
   db.exec('ALTER TABLE owned_privacy_requests RENAME TO owned_privacy_requests_previous;');
   db.exec(tableSql);
   db.exec(`INSERT INTO owned_privacy_requests(id,owner_id,kind,status,created_at,updated_at)
    SELECT id,owner_id,kind,status,created_at,updated_at FROM owned_privacy_requests_previous;
    DROP TABLE owned_privacy_requests_previous;`);
  }else{db.exec(tableSql)}
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS owned_privacy_one_open
   ON owned_privacy_requests(owner_id,kind) WHERE status IN ('received','in_progress');
   CREATE INDEX IF NOT EXISTS owned_privacy_request_owner ON owned_privacy_requests(owner_id,created_at,id);`);
  db.exec('RELEASE privacy_schema');
 }catch(e){
  db.exec('ROLLBACK TO privacy_schema; RELEASE privacy_schema');
  throw e;
 }
}
function view(row,at){
 const base={id:row.id,kind:row.kind,status:row.status,createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString(),note:null};
 if(row.kind!=='delete'){
  return row.status==='completed'?{...base,downloadUntil:new Date(row.updated_at+PRIVACY_GRACE_MS).toISOString()}:base;
 }
 const scheduled=['received','in_progress'].includes(row.status);
 const deadline=row.created_at+PRIVACY_GRACE_MS;
 return {...base,executeAfter:scheduled?new Date(deadline).toISOString():null,canCancel:row.status==='received'&&at>=row.created_at&&at<deadline};
}
function validateRequest(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||!kinds.has(input.kind)||input.confirm!==true){
  throw fail('PRIVACY_REQUEST_INVALID',400);
 }
}
function validateCancel(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==1||input.confirm!==true){throw fail('PRIVACY_REQUEST_INVALID',400)}
}
function currentTime(clock){
 const at=clock();
 if(!Number.isSafeInteger(at)||at<0||at>MAX_TIME-PRIVACY_GRACE_MS){throw fail('PRIVACY_CLOCK_INVALID',500)}
 return at;
}
export function privacyRequestsAccess(db,ownerId,{clock=Date.now}={}){
 if(!validOwner(ownerId)){throw fail('PRIVACY_OWNER_REQUIRED',500)}
 const list=db.prepare('SELECT id,kind,status,created_at,updated_at FROM owned_privacy_requests WHERE owner_id=? ORDER BY created_at DESC,id');
 const read=db.prepare('SELECT id,kind,status,created_at,updated_at FROM owned_privacy_requests WHERE owner_id=? AND id=?');
 const insert=db.prepare(`INSERT INTO owned_privacy_requests(id,owner_id,kind,status,created_at,updated_at)
 VALUES(?,?,?,'received',?,?) ON CONFLICT(owner_id,kind) WHERE status IN ('received','in_progress') DO NOTHING`);
 const cancel=db.prepare(`UPDATE owned_privacy_requests SET status='cancelled',updated_at=?
 WHERE owner_id=? AND id=? AND kind='delete' AND status='received' AND created_at<=? AND updated_at<=? AND created_at>?`);
 return Object.freeze({
  listPrivacyRequests:()=>{
   const rows=list.all(ownerId);
   if(!rows.length){return []}
   const at=currentTime(clock);
   return rows.map(row=>view(row,at));
  },
  receivePrivacyRequest(input){
   validateRequest(input);
   const at=currentTime(clock),id=randomUUID();
   if(insert.run(id,ownerId,input.kind,at,at).changes!==1){throw fail('PRIVACY_REQUEST_ALREADY_OPEN',409)}
   return view({id,kind:input.kind,status:'received',created_at:at,updated_at:at},at);
  },
  cancelPrivacyRequest(id,input){
   validateCancel(input);
   if(typeof id!=='string'||id.length>128){throw fail('PRIVACY_REQUEST_NOT_FOUND',404)}
   const at=currentTime(clock);
   if(cancel.run(at,ownerId,id,at,at,at-PRIVACY_GRACE_MS).changes!==1){
    if(!read.get(ownerId,id)){throw fail('PRIVACY_REQUEST_NOT_FOUND',404)}
    throw fail('PRIVACY_REQUEST_NOT_CANCELLABLE',409);
   }
   return view(read.get(ownerId,id),at);
  }
 });
}
