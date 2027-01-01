#!/usr/bin/env node
// Private, read-only replay of the actual archived Responses bytes.
// Never opens the operator access, provider, grant, web host or writable DB.
import {DatabaseSync} from 'node:sqlite';
import {lstatSync,realpathSync,readFileSync,readdirSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {auditGeneralOperatorRecord} from '../server/reference-general-operator-ledger.mjs';
import {openGeneralOperatorArchive} from '../server/reference-general-operator-archive.mjs';
import {summarizeGeneralReadback} from './research-general-readback-diagnostics.mjs';
import {summarizeSolCost} from './research-general-sol-cost.mjs';
import {inputFingerprint} from '../server/reference-general-input-canonical.mjs';
import {isTravelerAnswerSnapshot} from '../server/reference-traveler-answer-snapshot.mjs';
import {isDateConversionDraft} from '../server/reference-general-date-conversion-ledger.mjs';
import {projectDateConversionAnswer} from '../server/reference-traveler-date-conversion-result.mjs';
import {fail,uuid} from '../server/reference-general-rehearsal-record.mjs';

const invalid=()=>fail('GENERAL_OPERATOR_READBACK_INVALID');
const privateOwned=info=>(info.mode&0o077)===0&&(typeof process.getuid!=='function'||info.uid===process.getuid());
function privateFile(path,optional=false){
 try{
  const info=lstatSync(path);
  if(!info.isFile()||info.nlink!==1||!privateOwned(info))throw invalid();
  return true;
 }catch(error){
  if(optional&&error.code==='ENOENT'){return false}
  throw error;
 }
}
function readDatabase(directory,name,optional=false){
 const path=join(directory,name);
 if(!privateFile(path,optional))return null;
 for(const suffix of ['-wal','-shm','-journal'])privateFile(path+suffix,true);
 const db=new DatabaseSync(path,{readOnly:true});
 try{db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000');return db}catch(error){db.close();throw error}
}
const fixtureDir=fileURLToPath(new URL('../server/fixtures/general-calibration/',import.meta.url));
function calibrationInputs(){
 return readdirSync(fixtureDir).filter(name=>/^CAL-\d{2}\.json$/.test(name)).map(name=>JSON.parse(readFileSync(join(fixtureDir,name),'utf8')));
}
function calibrationLabel(state,profiles){
 const found=profiles.filter(p=>inputFingerprint({...p.input,requestId:state.requestId})===state.snapshot.inputFingerprint);
 return found.length===1?found[0].label:null;
}
function receiptWindow(receipt){
 return [receipt.issuedAt,receipt.issuedAt+receipt.timeoutMs+60000];
}
function eventWindow(db,row,receipt){
 const next=db.prepare('SELECT MIN(claimed_at) AS at FROM general_operator_requests WHERE claimed_at>?').get(row.claimed_at).at;
 const [start,end]=receiptWindow(receipt);
 return [start,Math.min(next??Infinity,end)];
}
function windowAssociation(rows){
 if(rows.length===1)return 'time_window_only';
 return rows.length?'ambiguous':'no_event';
}
function usageEvidence(db,state,window){
 const id=state.diagnostic?.usageAttemptId;
 if(!db)return {association:'ledger_missing',event:null,candidates:0};
 if(uuid(id)){
  // A receipt-bound UUID identifies this attempt even when another owner
  // claims a separate request before metering starts. Only a time-only
  // heuristic must stop at the next claim. Keep the receipt's own bounds.
  const event=db.prepare("SELECT id,started_at,finished_at,outcome,input_tokens,cached_tokens,output_tokens,reasoning_tokens,search_calls,estimated_usd FROM usage_events WHERE id=? AND provider='openai' AND operation='discovery' AND started_at>=? AND started_at<?").get(id,...receiptWindow(state.receipt))??null;
  return {association:event?'receipt_attempt_id':'attempt_not_found',event,candidates:event?1:0};
 }
 // Older rows lack an attempt ID. A unique time-window candidate is useful
 // for diagnosis but never establishes an exact billing association.
 const rows=db.prepare("SELECT id,started_at,finished_at,outcome,input_tokens,cached_tokens,output_tokens,reasoning_tokens,search_calls,estimated_usd FROM usage_events WHERE provider='openai' AND operation='discovery' AND started_at>=? AND started_at<? ORDER BY started_at LIMIT 2").all(...window);
 return {association:windowAssociation(rows),event:rows.length===1?rows[0]:null,candidates:rows.length};
}
function operationsEvidence(db,window){
 if(!db)return {association:'ledger_missing',event:null};
 const rows=db.prepare("SELECT outcome,category,at,duration_ms FROM ops_events WHERE operation='provider_openai_discovery' AND at>=? AND at<? ORDER BY at LIMIT 2").all(...window);
 return {association:windowAssociation(rows),event:rows.length===1?rows[0]:null};
}
function reviewReadback(state,response){
 if(!isDateConversionDraft(state.snapshot))return summarizeGeneralReadback(state.snapshot,response);
 if(!response)return null;
 try{
  const projected=projectDateConversionAnswer(state,response);
  return {status:projected.review.conflicts.length?'review_needed':'conditional',canApprove:false,dayCount:projected.view.days.length,
   task:'traveler_answer_date_conversion',issues:projected.review.conflicts.map(item=>item.code),pending:projected.review.unresolved.map(item=>item.code)};
 }catch{return {status:'review_needed',canApprove:false,task:'traveler_answer_date_conversion',issues:['GENERAL_MODEL_RESPONSE_INVALID']}}
}
function reportRow(row,{db,usage,operations,archive,scope,profiles}){
 const {state,original}=auditGeneralOperatorRecord(row,scope,archive);
 const window=eventWindow(db,row,state.receipt),diagnostic=state.diagnostic;
 const wire=original?{sha256:original.sha256,byteCount:original.byteCount,httpStatus:original.httpStatus,
  providerRequestId:original.providerRequestId,receivedAt:original.receivedAt}:null;
 return {requestId:state.requestId,receiptId:state.receipt.receiptId,case:isDateConversionDraft(state.snapshot)?null:calibrationLabel(state,profiles),
  status:state.status,timing:state.timing,original:original?wire:null,review:reviewReadback(state,original?.response),
  diagnostic:diagnostic?{outcome:diagnostic.outcome,recordedOutcome:diagnostic.recordedOutcome??null,httpStatus:diagnostic.httpStatus,providerRequestId:diagnostic.providerRequestId,
   errorCode:diagnostic.errorCode??null,failureStage:diagnostic.failureStage??null,transportErrorCode:diagnostic.transportErrorCode??null,
   billingReviewRequired:diagnostic.billingReviewRequired??null,reportedUsage:diagnostic.reportedUsage??null}:null,
  estimatedReportedUsd:diagnostic?.reportedUsage?.estimatedUsd??null,
  publishedStandardEstimate:summarizeSolCost(state.snapshot.requestBody,original?.response,{synthetic:scope==='single_operator_test_request'}),
  reservedMicros:state.receipt.estimate.reservedMicros,usage:usageEvidence(usage,state,window),operations:operationsEvidence(operations,window)};
}
function checkedReport(row,props){
 try{return reportRow(row,props)}
 catch(error){return {requestId:row.request_id,status:'readback_error',errorCode:
  typeof error?.code==='string'&&/^[A-Z_]{1,80}$/.test(error.code)?error.code:'GENERAL_OPERATOR_READBACK_FAILED'}}
}
function validateReadbackDirectory(directory,owner){
 if(!isAbsolute(directory)||realpathSync(directory)!==directory||!privateOwned(lstatSync(directory))||!lstatSync(directory).isDirectory()||
  typeof owner!=='string'||!owner.trim())throw invalid();
}
function readOperatorDatabase(directory,testOnly){
 const db=readDatabase(directory,testOnly?'general-operator-test.sqlite':'general-operator.sqlite');
 try{
  if(db.prepare('PRAGMA application_id').get().application_id!==(testOnly?0x52494754:0x5249474c))throw invalid();
  return db;
 }catch(error){db.close();throw error}
}
// Internal owner-scoped read for an independent library job. The raw answer
// remains in-process, never printed by the readback CLI. A caller must know
// the exact original's digest, not merely a request ID or a parsed result.
export function readOwnedNativeArchiveForLibrary(directory,owner,requestId,sha256,{testOnly=false}={}){
 validateReadbackDirectory(directory,owner);
 if(typeof testOnly!=='boolean'||!uuid(requestId)||typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256))throw invalid();
 const db=readOperatorDatabase(directory,testOnly);
 try{
  const row=db.prepare('SELECT * FROM general_operator_requests WHERE owner_id=? AND request_id=? AND receipt IS NOT NULL AND result IS NOT NULL').get(owner,requestId);
  if(!row)throw invalid();
  const scope=testOnly?'single_operator_test_request':'single_live_general_request';
  const {state,original}=auditGeneralOperatorRecord(row,scope,openGeneralOperatorArchive(directory));
  if(state.status!=='completed'||!isTravelerAnswerSnapshot(state.snapshot)||original?.sha256!==sha256||!original.response)throw invalid();
  return {snapshot:state.snapshot,raw:original.response};
 }finally{db.close()}
}
export function readGeneralOperatorStore(directory,owner,{testOnly=false,requestIds=[]}={}){
 validateReadbackDirectory(directory,owner);
 if(!Array.isArray(requestIds)||requestIds.some(id=>!uuid(id)))throw invalid();
 let db,usage,operations;
 try{
  db=readOperatorDatabase(directory,testOnly);
  usage=readDatabase(directory,'general-operator-usage.sqlite',true);
  operations=readDatabase(directory,'general-operator-operations.sqlite',true);
  const rows=db.prepare('SELECT * FROM general_operator_requests WHERE owner_id=? AND receipt IS NOT NULL ORDER BY claimed_at,request_id').all(owner);
  const selected=requestIds.length?rows.filter(r=>requestIds.includes(r.request_id)):rows;
  if(requestIds.some(id=>!selected.some(r=>r.request_id===id)))throw invalid();
  const props={db,usage,operations,archive:openGeneralOperatorArchive(directory),scope:testOnly?'single_operator_test_request':'single_live_general_request',profiles:calibrationInputs()};
  return {mode:'read_only',networkRequests:0,claims:selected.map(row=>checkedReport(row,props))};
 }finally{operations?.close();usage?.close();db?.close()}
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
 try{
  const [directory,...requestIds]=process.argv.slice(2);
  console.log(JSON.stringify(readGeneralOperatorStore(directory,process.env.RIHLA_GENERAL_OWNER_ID,{requestIds}),null,2));
 }catch(error){console.error(error?.code==='GENERAL_OPERATOR_READBACK_INVALID'?error.code:'GENERAL_OPERATOR_READBACK_FAILED');process.exitCode=1}
}
