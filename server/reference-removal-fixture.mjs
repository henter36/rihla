// Only instantiated by the in-memory partial fixture. A preview binds the
// original row and the exact projected result, never a client-supplied plan.
import {randomUUID,createHash} from 'node:crypto';
import {withoutPartialVisit} from './reference-partial-draft.mjs';

const ttl=60000;
const failure=code=>Object.assign(new Error(code),{code});
const ensure=(ok,code='INVALID_REQUEST')=>{if(!ok)throw failure(code)};
const digest=(...values)=>createHash('sha256').update(JSON.stringify(values)).digest('hex');
const targetKeys=['tripId','dayId','visitId','baseRevision','action'];
const decisionKeys=[...targetKeys,'previewId','decisionId','decision'];
const lookupKeys=['tripId','decisionId'];
const meta={readiness:'draft',bookingExecuted:false};
const count=plan=>plan.issues.filter(issue=>issue.code==='LEG_MISSING').length;
const target=value=>Object.fromEntries(targetKeys.map(k=>[k,value[k]]));
function validate(input,keys,uuid){
 ensure(input&&typeof input==='object'&&!Array.isArray(input));
 ensure(Object.keys(input).length===keys.length&&keys.every(k=>Object.hasOwn(input,k)));
 ensure(uuid(input.tripId));
 if(keys!==targetKeys)ensure(uuid(input.decisionId));
 if(keys===lookupKeys)return;
 ensure(input.action==='remove'&&input.baseRevision>=1&&Number.isSafeInteger(input.baseRevision+1)&&Number.isSafeInteger(input.baseRevision));
 ensure([input.dayId,input.visitId].every(v=>typeof v==='string'&&v.trim().length>0));
 if(keys===decisionKeys)ensure(uuid(input.previewId)&&['approve','reject'].includes(input.decision));
}
function receipt(request){
 const approved=request.decision==='approve';
 return {...request,...meta,outcome:approved?'saved':'declined',revision:request.baseRevision+Number(approved)};
}
function fingerprint(row){
 return digest(row.owner,row.trip,row.preview,row.expires,row.source,row.change,row.decision,row.result);
}
function checked(row){
 ensure(row,'NOT_FOUND');
 ensure(row.seal===fingerprint(row),'FIXTURE_UNAVAILABLE');
 return row;
}
function change(snapshot,request){
 const {trip,context}=snapshot;
 ensure(trip.revision===request.baseRevision,'REVISION_CONFLICT');
 const before=trip.referencePlan;
 const after=withoutPartialVisit(before,request.dayId,request.visitId,context);
 return {before,after};
}
function journal(db){
 db.exec(`CREATE TABLE IF NOT EXISTS partial_removals(
  owner TEXT NOT NULL, trip TEXT NOT NULL, preview TEXT NOT NULL, expires INTEGER NOT NULL,
  source TEXT NOT NULL, change TEXT NOT NULL, decision TEXT, result TEXT, seal TEXT NOT NULL,
  PRIMARY KEY(owner,preview), UNIQUE(owner,decision))`);
 return {
  insert:db.prepare('INSERT INTO partial_removals VALUES(?,?,?,?,?,?,NULL,NULL,?)'),
  preview:db.prepare('SELECT * FROM partial_removals WHERE owner=? AND preview=?'),
  decision:db.prepare('SELECT * FROM partial_removals WHERE owner=? AND decision=?'),
  finish:db.prepare('UPDATE partial_removals SET decision=?,result=?,seal=? WHERE owner=? AND preview=? AND decision IS NULL')
 };
}
export function removalFixture({db,owner,uuid,now,transaction,snapshot,commit,owns}){
 const sql=journal(db);
 function preview(input){
  const request=target(input),base=snapshot(input.tripId);
  const {before,after}=change(base,request);
  const previewId=randomUUID(),expires=now()+ttl;
  const row={owner,trip:input.tripId,preview:previewId,expires,source:base.hash,
   change:digest(request,after),decision:null,result:null};
  sql.insert.run(owner,row.trip,previewId,expires,row.source,row.change,fingerprint(row));
  const day=plan=>plan.days.find(d=>d.id===request.dayId);
  return {...request,...meta,previewId,expiresAt:new Date(expires).toISOString(),
   before:day(before),after:day(after),unverifiedBefore:count(before),unverifiedAfter:count(after)};
 }
 function recover({tripId,decisionId}){
  const row=sql.decision.get(owner,decisionId);
  if(!row||row.trip!==tripId)return {tripId,decisionId,outcome:'unknown'};
  return JSON.parse(checked(row).result);
 }
 function decide(input){
  const prior=sql.decision.get(owner,input.decisionId);
  if(prior){
   ensure(checked(prior).trip===input.tripId&&prior.result===JSON.stringify(receipt(input)),'DECISION_CONFLICT');
   return JSON.parse(prior.result);
  }
  const row=checked(sql.preview.get(owner,input.previewId));
  ensure(row.trip===input.tripId,'NOT_FOUND');
  ensure(row.decision===null,'PREVIEW_CONSUMED');
  ensure(now()<row.expires,'PREVIEW_EXPIRED');
  const base=snapshot(input.tripId);
  const {after}=change(base,input);
  ensure(row.source===base.hash&&row.change===digest(target(input),after),'CONTEXT_CHANGED');
  if(input.decision==='approve')commit(base,after);
  const value=receipt(input);
  row.decision=input.decisionId;
  row.result=JSON.stringify(value);
  ensure(sql.finish.run(row.decision,row.result,fingerprint(row),owner,input.previewId).changes===1,'PREVIEW_CONSUMED');
  return value;
 }
 const wrap=(keys,operation)=>input=>{
  validate(input,keys,uuid);
  const ordered=Object.fromEntries(keys.map(k=>[k,input[k]]));
  return transaction(()=>{
   ensure(owns(input.tripId),'NOT_FOUND');
   return operation(ordered);
  });
 };
 return Object.freeze({preview:wrap(targetKeys,preview),decide:wrap(decisionKeys,decide),recover:wrap(lookupKeys,recover)});
}
