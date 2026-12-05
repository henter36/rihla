// Durable intake for privacy requests. The trusted server resolves ownerId.
// Receipt is not completion. No document contents, tokens or user notes are stored.
import {randomUUID} from 'node:crypto';
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const kinds=new Set(['export','delete']);
const validOwner=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
export function initializePrivacyRequests(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_privacy_requests(
   id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,
   kind TEXT NOT NULL CHECK(kind IN ('export','delete')),
   status TEXT NOT NULL CHECK(status IN ('received','in_progress','completed','rejected')),
   created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL CHECK(updated_at>=created_at));
 CREATE UNIQUE INDEX IF NOT EXISTS owned_privacy_one_open
 ON owned_privacy_requests(owner_id,kind) WHERE status IN ('received','in_progress');
 CREATE INDEX IF NOT EXISTS owned_privacy_request_owner
 ON owned_privacy_requests(owner_id,created_at,id);`);
}
function view(row){
 return {id:row.id,kind:row.kind,status:row.status,createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString(),note:null};
}
function validateRequest(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||!kinds.has(input.kind)||input.confirm!==true){
  throw fail('PRIVACY_REQUEST_INVALID',400);
 }
}
export function privacyRequestsAccess(db,ownerId,{clock=Date.now}={}){
 if(!validOwner(ownerId)){throw fail('PRIVACY_OWNER_REQUIRED',500)}
 const list=db.prepare('SELECT id,kind,status,created_at,updated_at FROM owned_privacy_requests WHERE owner_id=? ORDER BY created_at DESC,id');
 const insert=db.prepare(`INSERT INTO owned_privacy_requests(id,owner_id,kind,status,created_at,updated_at)
 VALUES(?,?,?,'received',?,?) ON CONFLICT(owner_id,kind) WHERE status IN ('received','in_progress') DO NOTHING`);
 return Object.freeze({
  listPrivacyRequests:()=>list.all(ownerId).map(view),
  receivePrivacyRequest(input){
   validateRequest(input);
   const at=clock();
   if(!Number.isSafeInteger(at)||at<0||at>8640000000000000){throw fail('PRIVACY_CLOCK_INVALID',500)}
   const id=randomUUID();
   if(insert.run(id,ownerId,input.kind,at,at).changes!==1){throw fail('PRIVACY_REQUEST_ALREADY_OPEN',409)}
   return view({id,kind:input.kind,status:'received',created_at:at,updated_at:at});
  }
 });
}
