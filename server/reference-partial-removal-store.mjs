// #603 isolated SQLite removal ledger. The host owns the transaction and
// current trip/context access. No provider, production route or second trip.
import {randomUUID,createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {removePartialReferenceVisit} from './reference-partial-draft.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const label=x=>typeof x==='string'&&x.trim().length>0;
const keys=['tripId','dayId','visitId','action','baseRevision'];
const exact=(x,k)=>x!=null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v));
function previewInput(x){
 return uuid(x.tripId)&&label(x.dayId)&&label(x.visitId)&&x.action==='remove'&&
  Number.isSafeInteger(x.baseRevision)&&x.baseRevision>=1&&Number.isSafeInteger(x.baseRevision+1);
}
function check(x,mode){
 let fields=keys;
 if(mode==='recover')fields=['tripId','decisionId'];
 if(mode==='decide')fields=[...keys,'previewId','decisionId','decision'];
 if(!exact(x,fields)){throw fail('INVALID_REQUEST')}
 if(mode==='recover'){
  if(!uuid(x.tripId)||!uuid(x.decisionId)){throw fail('INVALID_REQUEST')}
 }else if(!previewInput(x)||(mode==='decide'&&(!uuid(x.previewId)||!uuid(x.decisionId)||!['approve','reject'].includes(x.decision)))){
  throw fail('INVALID_REQUEST');
 }
}
const requestOf=x=>Object.fromEntries(keys.map(k=>[k,x[k]]));
const count=plan=>plan.days.reduce((n,d)=>n+d.legs.filter(l=>l.status==='unverified').length,0);
const dayOf=(plan,id)=>plan.days.find(d=>d.id===id);
const digest=(owner,kind,id,body)=>createHash('sha256').update(JSON.stringify([owner,kind,id,body])).digest('hex');
function checkedBody(owner,kind,id,row){
 if(digest(owner,kind,id,row.body)!==row.fingerprint){throw fail('FIXTURE_UNAVAILABLE')}
 try{return JSON.parse(row.body)}catch{throw fail('FIXTURE_UNAVAILABLE')}
}

function previewValue(input,original,next,previewId,expiresAt){
 return {...requestOf(input),previewId,expiresAt:new Date(expiresAt).toISOString(),
  before:dayOf(original,input.dayId),after:dayOf(next,input.dayId),
  unverifiedBefore:count(original),unverifiedAfter:count(next),bookingExecuted:false,readiness:'draft'};
}
function receiptValue(input){
 const approved=input.decision==='approve';
 return {...input,outcome:approved?'saved':'declined',revision:input.baseRevision+(approved?1:0),
  bookingExecuted:false,readiness:'draft'};
}
function requireRevision(input,state){
 if(state.record.trip.revision!==input.baseRevision){throw fail('REVISION_CONFLICT')}
}
export function partialRemovalAccess(db,{ownerId,clock,ttlMinutes,transaction,exists,read,write}){
 db.exec(`CREATE TABLE IF NOT EXISTS partial_removal_previews(
  owner_id TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, fingerprint TEXT NOT NULL,
  PRIMARY KEY(owner_id,id));
 CREATE TABLE IF NOT EXISTS partial_removal_receipts(
  owner_id TEXT NOT NULL, id TEXT NOT NULL, preview_id TEXT NOT NULL, body TEXT NOT NULL, fingerprint TEXT NOT NULL,
  PRIMARY KEY(owner_id,id), UNIQUE(owner_id,preview_id),
  FOREIGN KEY(owner_id,preview_id) REFERENCES partial_removal_previews(owner_id,id));`);
 const lookup=db.prepare('SELECT body,fingerprint,preview_id FROM partial_removal_receipts WHERE owner_id=? AND id=?');
 const used=db.prepare('SELECT id FROM partial_removal_receipts WHERE owner_id=? AND preview_id=?');
 const find=db.prepare('SELECT body,fingerprint FROM partial_removal_previews WHERE owner_id=? AND id=?');
 const insertPreview=db.prepare('INSERT INTO partial_removal_previews(owner_id,id,body,fingerprint) VALUES(?,?,?,?)');
 const insertReceipt=db.prepare('INSERT INTO partial_removal_receipts(owner_id,id,preview_id,body,fingerprint) VALUES(?,?,?,?,?)');
 function requireOwner(id){if(!exists(id)){throw fail('NOT_FOUND')}}
 function preview(input){
  check(input,'preview');
  return transaction(()=>{
   requireOwner(input.tripId);
   const state=read(input.tripId);requireRevision(input,state);
   const original=state.record.trip.referencePlan;
   const next=removePartialReferenceVisit(original,state.current,input);
   const id=randomUUID(),expiresAt=clock()+ttlMinutes*60000;
   const view=previewValue(input,original,next,id,expiresAt);
   const body=JSON.stringify({view,sourceFingerprint:state.row.partial_result_fingerprint,
    contextFingerprint:state.record.contextFingerprint,next});
   insertPreview.run(ownerId,id,body,digest(ownerId,'preview',id,body));
   return view;
  });
 }
 function readReceipt(row,id){
  const result=checkedBody(ownerId,'receipt',id,row);
  if(result.decisionId!==id||result.previewId!==row.preview_id){throw fail('FIXTURE_UNAVAILABLE')}
  return result;
 }
 function replay(input){
  const prior=lookup.get(ownerId,input.decisionId);
  if(!prior){return null}
  const result=readReceipt(prior,input.decisionId);
  if(!isDeepStrictEqual(result,receiptValue(input))){throw fail('DECISION_CONFLICT')}
  return result;
 }
 function checkedPreview(input){
  const row=find.get(ownerId,input.previewId);
  if(!row){throw fail('NOT_FOUND')}
  const stored=checkedBody(ownerId,'preview',input.previewId,row);
  if(stored.view.previewId!==input.previewId||!isDeepStrictEqual(requestOf(stored.view),requestOf(input))){
   throw fail('DECISION_CONFLICT');
  }
  if(used.get(ownerId,input.previewId)){throw fail('PREVIEW_CONSUMED')}
  if(Date.parse(stored.view.expiresAt)<=clock()){throw fail('PREVIEW_EXPIRED')}
  return stored;
 }
 function verifyDiff(input,state,stored){
  requireRevision(input,state);
  if(stored.contextFingerprint!==state.record.contextFingerprint){throw fail('CONTEXT_CHANGED')}
  if(stored.sourceFingerprint!==state.row.partial_result_fingerprint){throw fail('REVISION_CONFLICT')}
  const original=state.record.trip.referencePlan;
  const next=removePartialReferenceVisit(original,state.current,input);
  const view=previewValue(input,original,next,input.previewId,Date.parse(stored.view.expiresAt));
  if(!isDeepStrictEqual(next,stored.next)||!isDeepStrictEqual(view,stored.view)){throw fail('INVALID_REMOVAL')}
  return next;
 }
 function decide(input){
  check(input,'decide');
  return transaction(()=>{
   requireOwner(input.tripId);
   const prior=replay(input);if(prior){return prior}
   const stored=checkedPreview(input),state=read(input.tripId);
   const next=verifyDiff(input,state,stored),result=receiptValue(input);
   if(result.outcome==='saved'){write(state,next,result.revision)}
   const body=JSON.stringify(result);
   insertReceipt.run(ownerId,input.decisionId,input.previewId,body,digest(ownerId,'receipt',input.decisionId,body));
   return result;
  });
 }
 function recover(input){
  check(input,'recover');
  return transaction(()=>{
   requireOwner(input.tripId);
   const row=lookup.get(ownerId,input.decisionId);
   if(!row){return {...input,outcome:'unknown'}}
   const receipt=readReceipt(row,input.decisionId);
   if(receipt.tripId!==input.tripId){throw fail('NOT_FOUND')}
   return receipt;
  });
 }
 return Object.freeze({preview,decide,recover});
}
