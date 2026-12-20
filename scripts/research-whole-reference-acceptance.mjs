// Offline operator acceptance for the approved public whole-trip pilot.
// This is an isolated fixture, not a provider dispatcher or a web/device test.
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {isDeepStrictEqual} from 'node:util';
import {auditWholeReferencePilot,replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
import {wholeReferencePilotCase} from '../server/reference-whole-pilot-report.mjs';
import {readWholePilotArtifacts,matchesWholePilotBenchmark} from '../server/reference-whole-pilot-artifacts.mjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {wholeReferenceLedgerAccess} from '../server/reference-whole-journey-ledger.mjs';
import reference from '../mobile/ui/reference-plan-view.cjs';
import {journeyRows,savedRevision} from '../mobile/ui/whole-journey.cjs';
import {matchesTrip} from '../mobile/ui/program-refresh.cjs';

const ownerId='pilot-acceptance';
// A reproducible clock for this historical public scenario, not a validity claim.
const fixtureTime='2026-12-18T12:00:00Z';
const clock=()=>Date.parse(fixtureTime);

function ensure(condition){
 if(!condition)throw Object.assign(new Error('REFERENCE_WHOLE_ACCEPTANCE_MISMATCH'),{code:'REFERENCE_WHOLE_ACCEPTANCE_MISMATCH'});
}
function withLedger(path,context,operation){
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
  const ledger=wholeReferenceLedgerAccess(db,{ownerId,clock,referenceFixtures:true,
   readContext:id=>id===context.input.requestId?context:null});
  return operation(ledger,db);
 }finally{db.close()}
}
function viewOf(model){
 ensure(model?.journey&&model.plan);
 const plan=reference.planView(model.plan);
 ensure(plan&&plan.days.length===model.journey.referencePlan.days.length);
 return {plan,rows:plan.days.map(day=>journeyRows(model.journey,day.id))};
}
function approveRecovered(ledger,id,draft){
 const recovered=ledger.recover(id);
 ensure(isDeepStrictEqual(recovered,draft));
 const preview=reference.fromDraft(recovered);
 ensure(preview?.canSave===true);
 const view=viewOf(preview);
 const approval={tripId:draft.trip.id,expectedFingerprint:draft.snapshotFingerprint,
  approval:reference.saveBody(preview.revision,preview.draftOnly)};
 const receipt=ledger.approve(id,approval);
 ensure(savedRevision(receipt,draft)!==null);
 return {view,receipt,approval};
}
function count(db){
 return {
  attempts:db.prepare('SELECT count(*) AS n FROM owned_attempts').get().n,
  drafts:db.prepare('SELECT count(*) AS n FROM owned_generation_drafts').get().n,
  trips:db.prepare('SELECT count(*) AS n FROM owned_trips').get().n
 };
}
function verifySaved(ledger,db,id,draft,{view,receipt,approval}){
 const tripId=draft.trip.id,revision=receipt.trip.revision;
 const recovered=ledger.recover(id);
 ensure(isDeepStrictEqual(recovered,{status:'saved',requestId:id,tripId,revision}));
 const model=ledger.get(tripId),list=ledger.list();
 ensure(list.length===1&&isDeepStrictEqual(list[0],model));
 ensure(matchesTrip(model,tripId,null,revision,draft.journey));
 const savedView=viewOf(reference.fromTripModel(model));
 ensure(isDeepStrictEqual(savedView,view));
 ensure(isDeepStrictEqual(ledger.approve(id,approval),receipt));
 const records=count(db);
 ensure(isDeepStrictEqual(records,{attempts:1,drafts:0,trips:1}));
 return {fixtureRequestId:recovered.requestId,acceptance:{status:'passed',fixtureTime,reopenCount:2,sameJourney:true,sameView:true,
  repeatedApprovalSameReceipt:true,records,days:view.plan.days.length,
  renderedVisits:view.plan.days.reduce((total,day)=>total+day.items.filter(item=>item.type==='visit').length,0),
  renderedJourneyRows:view.rows.reduce((total,rows)=>total+rows.length,0)}};
}
function acceptDraft(projection,input){
 const id=input.requestId;
 const {ownedAppointments}=referenceWholeInput(input),context={input,ownedAppointments};
 const dir=mkdtempSync(join(tmpdir(),'rihla-whole-acceptance-')),path=join(dir,'fixture.sqlite');
 try{
  openOwnedStore(path,{ownerId,clock}).close();
  const draft=withLedger(path,context,ledger=>{
   ensure(ledger.claim(id).created===true);
   return ledger.complete(id,{tripId:randomUUID(),projected:projection});
  });
  ensure(isDeepStrictEqual(draft.journey,projection.journey));
  const approved=withLedger(path,context,ledger=>approveRecovered(ledger,id,draft));
  return withLedger(path,context,(ledger,db)=>verifySaved(ledger,db,id,draft,approved));
 }finally{rmSync(dir,{recursive:true,force:true})}
}

export function runWholeReferenceAcceptance(claimText,reportText,{env={}}={}){
 const {input}=wholeReferencePilotCase(env);
 const {projection,...replayed}=replayWholeReferencePilot(claimText,reportText,{env});
 const outcome={...replayed,providerCalls:0};
 if(replayed.result!=='conditional_draft'){
  return {...outcome,acceptance:{status:'not_saved',reason:replayed.result}};
 }
 // The ordered city/date check is only an acceptance criterion for this
 // fixed benchmark; it does not constrain a traveler's live itinerary.
 if(!matchesWholePilotBenchmark(replayed.metrics)){
  return {...outcome,acceptance:{status:'not_saved',reason:'pilot_context_review'}};
 }
 return {...outcome,...acceptDraft(projection,input)};
}

// The operator selects the existing runner directory via its environment.
// Never accept an arbitrary file path/name or directory from CLI arguments.
const cliError=code=>Object.assign(new Error(code),{code});
function runOperatorAcceptance(){
 const diagnosticsOnly=process.argv.length===3&&process.argv[2]==='--diagnostics-only';
 if(process.argv.length!==2&&!diagnosticsOnly)throw cliError('REFERENCE_WHOLE_ACCEPTANCE_USAGE');
 const {claimText,reportText}=readWholePilotArtifacts(process.env);
 return diagnosticsOnly?auditWholeReferencePilot(claimText,reportText,{env:process.env}):
  runWholeReferenceAcceptance(claimText,reportText,{env:process.env});
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const result=runOperatorAcceptance();
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
 }catch(error){
  const code=typeof error?.code==='string'&&/^[A-Z0-9_]+$/.test(error.code)?error.code:'REFERENCE_WHOLE_ACCEPTANCE_FAILED';
  process.stderr.write(code+'\n');
  process.exitCode=1;
 }
}
