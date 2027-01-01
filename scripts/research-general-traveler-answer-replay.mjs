#!/usr/bin/env node
// Private owner acceptance on a disposable local copy. No provider, approval,
// credentials or writes to the original ledger/response. A trusted local
// browser runner may use the same bounded copy lifetime as the CLI.
// Optional --full-options before --all or the single request arguments:
// preview every option per group and save one valid choice per group.
// A forced process exit (including Ctrl-C) may leave a private temporary
// rihla-native-replay-* directory. After confirming the process has stopped,
// check for its abandoned copy locally; never delete the original store.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createReadStream,chmodSync,copyFileSync,existsSync,mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {readGeneralOperatorStore} from './research-general-operator-readback.mjs';
import {nativeAnswerContentDiagnostics} from './research-native-answer-diagnostics.mjs';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {fail,jsonHash,uuid} from '../server/reference-general-rehearsal-record.mjs';
import {readTravelerAnswerTripRecord} from '../server/reference-traveler-trip-record.mjs';
import {readTravelerAnswer} from '../server/reference-traveler-answer-read.mjs';

const invalid=()=>fail('GENERAL_NATIVE_REPLAY_INVALID');
const mismatch=()=>fail('GENERAL_NATIVE_REPLAY_SOURCE_CHANGED');
// Only fixed labels from the replay code are reportable. Never emit the
// underlying assertion/error text (it may contain private trip data).
class ReplayPhaseError extends Error{
 constructor(phase,cause){
  super('GENERAL_NATIVE_REPLAY_FAILED',{cause});
  this.phase=phase;
 }
}
const failurePhase=error=>error instanceof ReplayPhaseError?error.phase:'copy_or_integrity';
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const refused=new Set(['REFERENCE_EDIT_INVALID','REFERENCE_EDIT_PROTECTED','REFERENCE_EDIT_WINDOW_CONFLICT']);
const codes=items=>[...new Set(items.map(item=>item.code))].sort((a,b)=>a.localeCompare(b));
const dbName=testOnly=>testOnly?'general-operator-test.sqlite':'general-operator.sqlite';
const scope=testOnly=>testOnly?'single_operator_test_request':'single_live_general_request';
const archiveName=(testOnly,receiptId)=>'general-operator-response-'+scope(testOnly)+'-'+receiptId+'.json';

function selected(directory,owner,requestId,sha256,testOnly){
 const {claims}=readGeneralOperatorStore(directory,owner,{testOnly,requestIds:[requestId]});
 const [row]=claims;
 if(claims.length!==1||row.status!=='completed'||row.original?.sha256!==sha256||
  row.review?.task!=='traveler_answer'||row.review.canSaveDraft!==true||!uuid(row.receiptId))throw invalid();
 return row;
}
function selectedConversion(directory,owner,link,testOnly){
 const {claims}=readGeneralOperatorStore(directory,owner,{testOnly,requestIds:[link.requestId]});
 const [row]=claims;
 if(claims.length!==1||row.status!=='date_conversion_completed'||row.review?.task!=='traveler_answer_date_conversion'||
  row.receiptId!==link.receiptId||row.original?.sha256!==link.sha256)throw invalid();
 return row;
}
async function hashFile(path){
 const h=createHash('sha256');
 for await(const chunk of createReadStream(path))h.update(chunk);
 return h.digest('hex');
}
async function evidence(directory,file,archives=[]){
 // The SQLite shared-memory lock file can change even with read-only
 // access; compare the database, journal/WAL and exact archive bytes instead.
 const paths=[file,file+'-wal',file+'-journal',...archives];
 const pairs=await Promise.all(paths.map(async name=>{
  const path=join(directory,name);
  return [name,existsSync(path)?await hashFile(path):null];
 }));
 return Object.fromEntries(pairs);
}
async function copyLedger(directory,copy,file,archives){
 const db=new DatabaseSync(join(directory,file),{readOnly:true});
 try{db.exec('PRAGMA query_only=ON');await backup(db,join(copy,file))}finally{db.close()}
 chmodSync(join(copy,file),0o600);
 for(const archive of archives){
  copyFileSync(join(directory,archive),join(copy,archive));
  chmodSync(join(copy,archive),0o600);
 }
}
function convertedLink(db,owner,saved){
 if(!saved||saved.version!==7)return null;
 const {trip,conversion}=readTravelerAnswerTripRecord(JSON.parse(saved.body));
 if(trip.id!==saved.id||trip.revision!==saved.revision)throw invalid();
 const target=db.prepare('SELECT snapshot FROM general_operator_requests WHERE owner_id=? AND request_id=?').get(owner,trip.requestId);
 if(!target)throw invalid();
 const {source,snapshotFingerprint}=JSON.parse(target.snapshot),from=conversion.source.trip;
 // Verify the relation in the locked request before copying its archive,
 // not merely a receipt ID supplied by the saved projection.
 if(!source||snapshotFingerprint!==conversion.snapshotFingerprint||source.tripId!==from.id||
  source.requestId!==from.requestId||source.receiptId!==from.receiptId||
  source.baseRevision!==from.revision||source.archiveSha256!==from.archiveSha256)throw invalid();
 return {requestId:trip.requestId,receiptId:trip.receiptId,sha256:trip.archiveSha256};
}
function copiedState(directory,file,owner,requestId){
 const db=new DatabaseSync(join(directory,file),{readOnly:true});
 try{
  const row=db.prepare('SELECT snapshot FROM general_operator_requests WHERE owner_id=? AND request_id=?').get(owner,requestId);
  const saved=db.prepare(`SELECT id,revision,body,json_extract(body,'$.schemaVersion') AS version FROM owned_trips
   WHERE owner_id=? AND CASE WHEN json_valid(body) THEN
   (json_extract(body,'$.schemaVersion')=6 AND json_extract(body,'$.trip.requestId')=? OR
    json_extract(body,'$.schemaVersion')=7 AND json_extract(body,'$.conversion.source.trip.requestId')=?) ELSE 0 END`).all(owner,requestId,requestId);
  if(saved.length>1||!row)throw invalid();
  // No new request, receipt, reservation, diagnostic or grant on the copy.
  const claims=db.prepare('SELECT * FROM general_operator_requests ORDER BY request_id').all();
  const grants=db.prepare('SELECT * FROM general_operator_grants ORDER BY grant_id').all();
  const current=saved[0],snapshot=JSON.parse(row.snapshot);
  return {model:snapshot.requestBody.model,appointments:snapshot.context.ownedAppointments,taskIdentity:snapshot.taskIdentity,
   saved:current?{id:current.id,revision:current.revision}:null,converted:convertedLink(db,owner,current),ledger:jsonHash({claims,grants})};
 }finally{db.close()}
}
const entries=trip=>trip.view.days.flatMap(day=>day.schedule.map(entry=>({day,entry})));
const schedule=trip=>trip.view.days.map(day=>day.schedule);
const normalized=v=>typeof v==='string'?v.normalize('NFKC').trim().toLowerCase():null;
const same=(a,b)=>Boolean(normalized(a)&&normalized(a)===normalized(b));
function appointmentEntries(trip,appointments){
 return appointments.map(a=>entries(trip).filter(({day,entry})=>day.date===a.date&&entry.kind==='activity'&&same(entry.title,a.title)&&same(entry.place?.name,a.place)));
}
function protection(trips,trip,appointments){
 const matches=appointmentEntries(trip,appointments),unique=matches.filter(m=>m.length===1);
 let rejected=0,structuralRejected=0;
 for(const [i,items] of matches.entries()){
  if(items.length!==1)continue;
  const at=appointments[i].start;
  assert.throws(()=>trips.previewEdit({tripId:trip.id,baseRevision:trip.revision,
   activityId:items[0].entry.id,proposedStart:at<1425?at+15:at-15}),{code:'REFERENCE_EDIT_PROTECTED'});
  rejected++;
  const {day,entry}=items[0];
  const structural={tripId:trip.id,baseRevision:trip.revision,activityId:entry.id};
  assert.throws(()=>trips.previewEdit({...structural,kind:'remove_activity'}),{code:'REFERENCE_EDIT_PROTECTED'});
  structuralRejected++;
  const idea=day.optionalIdeas.find(option=>option.kind==='activity');
  if(idea){
   assert.throws(()=>trips.previewEdit({...structural,kind:'replace_activity',optionId:idea.id}),{code:'REFERENCE_EDIT_PROTECTED'});
   structuralRejected++;
  }
 }
 assert.equal(rejected,unique.length);
 return {owned:appointments.length,represented:unique.length,rejected,structuralRejected,unresolved:appointments.length-unique.length};
}
const travel=trip=>[trip.view.outbound,...trip.view.intercity,trip.view.return].filter(Boolean);
function optionTargetCommands(trip,target,kind){
 const options=kind==='select_travel'?[target.recommended,...target.alternatives]:target.options;
 return options.filter(o=>o&&o.id!==target.selectedOptionId).map(option=>({tripId:trip.id,baseRevision:trip.revision,
  kind,targetId:target.id,optionId:option.id}));
}
function optionCommands(trip,kind){
 const targets=kind==='select_travel'?travel(trip):trip.view.lodging;
 return targets.flatMap(target=>optionTargetCommands(trip,target,kind));
}
function visitCommands(trip){
 return trip.choices.map(choice=>({tripId:trip.id,baseRevision:trip.revision,activityId:choice.id,proposedStart:choice.proposedStart}));
}
// A valid draft may offer a structural edit but no movable time. Prefer
// a stored model alternative, falling back to removal of a flexible entry.
function activityCommands(trip){
 const base={tripId:trip.id,baseRevision:trip.revision};
 const replacements=trip.activityChoices.flatMap(choice=>choice.optionIds.map(optionId=>({...base,kind:'replace_activity',activityId:choice.activityId,optionId})));
 const removals=trip.activityChoices.filter(choice=>choice.canRemove).map(choice=>({...base,kind:'remove_activity',activityId:choice.activityId}));
 return [...replacements,...removals];
}
function stamp(minute){return String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0')}
function choiceCatalog(trip){
 return {travel:travel(trip).map(({id,recommended,alternatives,selectedOptionId})=>({id,recommended,alternatives,selectedOptionId})),
  lodging:trip.view.lodging.map(({id,options,selectedOptionId})=>({id,options,selectedOptionId}))};
}
function verifyVisit(before,after,command){
 const adjusted=structuredClone(schedule(before));
 const target=adjusted.flat().find(e=>e.id===command.activityId);
 assert.ok(target);
 const minutes=v=>Number(v.slice(0,2))*60+Number(v.slice(3));
 const duration=minutes(target.end)-minutes(target.start);
 target.start=stamp(command.proposedStart);target.end=stamp(command.proposedStart+duration);
 assert.deepEqual(schedule(after),adjusted);
 assert.deepEqual(choiceCatalog(after),choiceCatalog(before));
}
function verifyOption(before,after,command){
 const expected=choiceCatalog(before);
 const targets=command.kind==='select_travel'?expected.travel:expected.lodging;
 const target=targets.find(item=>item.id===command.targetId);
 assert.ok(target);
 target.selectedOptionId=command.optionId;
 assert.deepEqual(choiceCatalog(after),expected);
 assert.deepEqual(schedule(after),schedule(before));
}
function verifyActivity(before,after,command,originalView){
 const expected=structuredClone(before.view),actual=structuredClone(after.view);
 const day=expected.days.find(d=>d.schedule.some(e=>e.id===command.activityId));
 assert.ok(day);
 const index=day.schedule.findIndex(e=>e.id===command.activityId);
 const neighbours=new Set([day.schedule[index-1],day.schedule[index+1]].filter(e=>e?.kind==='transport').map(e=>e.id));
 if(command.kind==='replace_activity'){
  const idea=day.optionalIdeas.find(option=>option.id===command.optionId);
  assert.ok(idea);
  day.schedule[index]={...idea,id:command.activityId,replacementOptionId:idea.id};
 }else day.schedule.splice(index,1);
 // A previously used idea can return to its original position; keep the
 // archival order rather than reconstructing a list from the edited view.
 const used=new Set(day.schedule.map(entry=>entry.replacementOptionId));
 day.optionalIdeas=originalView.days.find(d=>d.id===day.id).optionalIdeas.filter(idea=>!used.has(idea.id));
 // Only adjacent transport links and the computed cost may be affected.
 // Preserve every transport's supplied fields and every other day's view.
 for(const d of [day,actual.days.find(d=>d.id===day.id)]){
  for(const entry of d.schedule)if(neighbours.has(entry.id))delete entry.links;
 }
 delete actual.costSummary;delete expected.costSummary;
 assert.deepEqual(actual,expected);
 const conflicts=new Set(before.review.conflicts.map(item=>jsonHash(item)));
 assert.ok(after.review.conflicts.every(item=>conflicts.has(jsonHash(item))));
}
function exercise(trips,trip,commands,verify){
 let blocked=0;
 for(const command of commands){
  let preview;
  try{preview=trips.previewEdit(command)}catch(error){
   if(!refused.has(error.code))throw error;
   blocked++;continue;
  }
  assert.deepEqual(trips.get(trip.id),trip); // preview never writes
  const saved=trips.approveEdit(command,preview.previewFingerprint);
  const after=trips.get(trip.id);
  assert.equal(after.revision,trip.revision+1);
  assert.equal(saved.trip.revision,after.revision);
  verify(trip,after,command);
  return {after,proof:{status:'saved',candidates:commands.length,blocked},replay:{command,fingerprint:preview.previewFingerprint,saved}};
 }
 return {after:trip,proof:{status:commands.length?'no_eligible_candidate':'no_candidate',candidates:commands.length,blocked},replay:null};
}
function previewOptionGroup(trips,trip,commands){
 let eligible=0,chosen=null;
 const refusals={};
 for(const command of commands){
  try{
   const preview=trips.previewEdit(command);
   eligible++;
   chosen??={command,fingerprint:preview.previewFingerprint};
  }catch(error){
   if(!refused.has(error.code))throw error;
   refusals[error.code]=(refusals[error.code]??0)+1;
  }
 }
 assert.deepEqual(trips.get(trip.id),trip);
 return {eligible,chosen,blocked:commands.length-eligible,refusals};
}
const groupStatus=(saved,count)=>saved?'saved':count?'no_eligible_candidate':'no_candidate';
function groupType(kind,id){
 if(kind==='select_lodging')return 'lodging';
 if(id==='outbound')return 'outbound';
 return id==='return'?'return':'intercity';
}
// Full coverage previews every non-selected option in a group against the
// same revision, then keeps the first valid choice on the disposable copy.
// The following group sees that edited revision, not an independent baseline.
function exerciseOptionGroups(trips,first,kind){
 const targets=kind==='select_travel'?travel(first):first.view.lodging;
 let after=first;
 const groups=[],edits=[];
 for(const [index,target] of targets.entries()){
  const before=after,commands=optionTargetCommands(before,target,kind);
  const {eligible,chosen,blocked,refusals}=previewOptionGroup(trips,before,commands);
  if(chosen){
   const saved=trips.approveEdit(chosen.command,chosen.fingerprint);
   after=trips.get(before.id);
   assert.equal(after.revision,before.revision+1);
   assert.equal(saved.trip.revision,after.revision);
   verifyOption(before,after,chosen.command);
   edits.push({replay:{...chosen,saved}});
  }
  groups.push({ordinal:index+1,type:groupType(kind,target.id),candidates:commands.length,eligible,blocked,refusals,
   status:groupStatus(chosen!==null,commands.length)});
 }
 const sum=field=>groups.reduce((total,group)=>total+group[field],0);
 const candidates=sum('candidates');
 return {after,edits,proof:{status:groupStatus(edits.length>0,candidates),
  candidates,eligible:sum('eligible'),blocked:sum('blocked'),groups}};
}
// The callback receives capabilities, never the copy directory or raw ledger.
function scopedCopy(directory,owner,requestId,initial,testOnly){
 const open=()=>openGeneralOperatorAccess(directory,{
  testOnly,liveEnabled:!testOnly,reopen:true,recoveryOnly:true,model:initial.model,env:{}
 });
 let connection=open(),tripId=initial.saved?.id??null;
 function api(){
  if(!connection)throw invalid();
  return connection.forOwner(owner);
 }
 const request=id=>{
  if(id!==requestId)throw invalid();
  return api();
 };
 const trip=id=>{
  if(!tripId||tripId!==id)throw invalid();
  return api().trips;
 };
 const reject=()=>{throw invalid()};
 const trips=Object.freeze({
  save(id,...args){
   const saved=request(id).trips.save(id,...args);
   if(tripId&&saved.trip.id!==tripId)throw invalid();
   tripId=saved.trip.id;
   return saved;
  },
  list(){api();return tripId?[trip(tripId).get(tripId)]:[]},
  get:id=>trip(id).get(id),
  previewEdit:command=>trip(command?.tripId).previewEdit(command),
  approveEdit:(command,fingerprint)=>trip(command?.tripId).approveEdit(command,fingerprint)
 });
 const bound=Object.freeze({
  createSession:reject,preview:reject,finalize:reject,run:reject,
  recover:id=>request(id).recover(id),result:id=>request(id).result(id),trips
 });
 const access=Object.freeze({forOwner:id=>{
  if(id!==owner)throw invalid();
  api();
  return bound;
 }});
 const settings=Object.freeze({access,owner,requestId,recoveryOnly:true,testOnly,travelerAnswer:true,
  reopen(){api();connection.close();connection=null;connection=open()}
 });
 // Internal proof only: the callback still cannot select or recover any
 // other request. The linked conversion is derived from the owned record.
 function convertedProjection(){
  if(!initial.converted)throw invalid();
  return api().dateConversionResult(initial.converted.requestId);
 }
 return {settings,convertedProjection,close(){connection?.close();connection=null}};
}
function runCopy(settings,initial,row,fullOptions,convertedProjection){
 let phase='recover';
 try{return exerciseCopy(settings,initial,row,next=>{phase=next},fullOptions,convertedProjection)}
 catch(error){throw new ReplayPhaseError(phase,error)}
}
function currentArchiveView(first,raw,initial,row,convertedProjection){
 if(!initial.converted){
  assert.equal(first.archiveSha256,row.original.sha256);
  return raw.travelerAnswer.view;
 }
 const link=initial.converted,result=convertedProjection();
 assert.equal(first.requestId,link.requestId);
 assert.equal(first.receiptId,link.receiptId);
 assert.equal(first.archiveSha256,link.sha256);
 assert.equal(first.convertedFrom?.requestId,row.requestId);
 assert.equal(first.convertedFrom?.receiptId,row.receiptId);
 assert.equal(result.status,'date_conversion_projected');
 assert.equal(result.source.tripId,first.id);
 assert.equal(result.source.requestId,row.requestId);
 assert.equal(result.source.archiveSha256,row.original.sha256);
 assert.equal(result.archive.receiptId,link.receiptId);
 assert.equal(result.archive.bodySha256,link.sha256);
 return result.proposed;
}
function exerciseCopy({access,owner,reopen},initial,row,phase,fullOptions,convertedProjection){
  const api=access.forOwner(owner),state=api.recover(row.requestId),raw=api.result(row.requestId);
  assert.equal(state.receipt.receiptId,row.receiptId);
  assert.equal(raw.travelerAnswer.status,'projected');
  const sourceAnswerContent=nativeAnswerContentDiagnostics(readTravelerAnswer(initial,raw.response),raw.travelerAnswer.view);
  phase('save_read');
  const saved=api.trips.save(row.requestId,state.binding,'draft');
  const first=api.trips.get(saved.trip.id);
  if(initial.saved)assert.deepEqual(saved.trip,{...initial.saved});
  else{assert.equal(first.revision,2);assert.deepEqual(first.view,raw.travelerAnswer.view)}
  const originalView=currentArchiveView(first,raw,initial,row,convertedProjection);
  assert.deepEqual(api.trips.save(row.requestId,state.binding,'draft'),saved);
  phase('appointment_protection');
  const fixed=protection(api.trips,first,initial.appointments??[]);
  phase('travel_edit');
  const travelEdit=fullOptions?exerciseOptionGroups(api.trips,first,'select_travel'):
   exercise(api.trips,first,optionCommands(first,'select_travel'),verifyOption);
  phase('lodging_edit');
  const lodgingEdit=fullOptions?exerciseOptionGroups(api.trips,travelEdit.after,'select_lodging'):
   exercise(api.trips,travelEdit.after,optionCommands(travelEdit.after,'select_lodging'),verifyOption);
  phase('time_edit');
  const timeEdit=exercise(api.trips,lodgingEdit.after,visitCommands(lodgingEdit.after),verifyVisit);
  phase('activity_edit');
  const activityEdit=exercise(api.trips,timeEdit.after,activityCommands(timeEdit.after),
  (before,after,command)=>verifyActivity(before,after,command,originalView));
 const final=activityEdit.after;
  phase('appointment_recheck');
  assert.deepEqual(appointmentEntries(final,initial.appointments??[]).map(m=>m.map(x=>x.entry)),
   appointmentEntries(first,initial.appointments??[]).map(m=>m.map(x=>x.entry)));
  phase('reopen_replay');
  reopen();
  const reopened=access.forOwner(owner),edits=[...(travelEdit.edits??[travelEdit]),...(lodgingEdit.edits??[lodgingEdit]),timeEdit,activityEdit];
  assert.deepEqual(reopened.trips.get(first.id),final);
  for(const {replay} of edits)if(replay)assert.deepEqual(
   reopened.trips.approveEdit(replay.command,replay.fingerprint),replay.saved);
  assert.deepEqual(reopened.trips.get(first.id),final);
  const recoveredRaw=reopened.result(row.requestId);
  assert.deepEqual(recoveredRaw.response,raw.response);
  const reopenedProjectionUnchanged=isDeepStrictEqual(recoveredRaw.travelerAnswer.view,raw.travelerAnswer.view);
  assert.equal(reopenedProjectionUnchanged,true);
  assert.equal(reopened.recover(row.requestId).receipt.receiptId,row.receiptId);
  assert.equal(reopened.trips.save(row.requestId,state.binding,'draft').trip.id,first.id);
  assert.deepEqual(currentArchiveView(final,raw,initial,row,convertedProjection),originalView);
  return {savedPreviously:initial.saved!==null,initialRevision:first.revision,finalRevision:final.revision,
   ...(initial.converted?{convertedFromSavedDraft:true}:{}),
   days:final.view.days.length,entries:entries(final).length,
   // An already edited or converted draft is not required to equal the original projection.
   sourceAnswerContent:{...sourceAnswerContent,reopenedProjectionUnchanged,initialSavedViewMatched:initial.saved===null?true:null},
   ...(fullOptions?{optionMode:'all_groups_sequential'}:{}),travel:travelEdit.proof,lodging:lodgingEdit.proof,visitTime:timeEdit.proof,
   activityEdit:{...activityEdit.proof,kind:activityEdit.replay?.command.kind??null},appointments:fixed,
   conflicts:codes(final.review.conflicts),unresolved:codes(final.review.unresolved),
   exactReplays:edits.filter(e=>e.replay).length,reopened:true};
}
function assertConversionCopy(copy,owner,initial,testOnly,conversion){
 if(conversion)assert.deepEqual(selectedConversion(copy,owner,initial.converted,testOnly).original,conversion.original);
}
// The testOnly path is available to trusted tests, not the owner CLI.
async function withVerifiedCopy(directory,owner,requestId,sha256,exercise,{testOnly=false}={}){
 if(!uuid(requestId)||!digest(sha256)||typeof testOnly!=='boolean'||typeof exercise!=='function')throw invalid();
 const row=selected(directory,owner,requestId,sha256,testOnly),file=dbName(testOnly);
 const original=copiedState(directory,file,owner,requestId);
 const archives=[archiveName(testOnly,row.receiptId)];
 const conversion=original.converted?selectedConversion(directory,owner,original.converted,testOnly):null;
 if(conversion)archives.push(archiveName(testOnly,conversion.receiptId));
 const first=await evidence(directory,file,archives);
 const copy=mkdtempSync(join(realpathSync(tmpdir()),'rihla-native-replay-'));
 try{
  await copyLedger(directory,copy,file,archives);
  const copied=selected(copy,owner,requestId,sha256,testOnly);
  assert.deepEqual(copied.original,row.original);
  const initial=copiedState(copy,file,owner,requestId);
  assert.deepEqual(initial,original);
  assertConversionCopy(copy,owner,initial,testOnly,conversion);
  const session=scopedCopy(copy,owner,requestId,initial,testOnly);
  let proof;
  try{proof=await exercise(session.settings,initial,copied,session.convertedProjection)}
  finally{
   session.close();
   const after=selected(copy,owner,requestId,sha256,testOnly);
   assert.deepEqual(after.original,row.original);
   for(const archive of archives)assert.equal(await hashFile(join(copy,archive)),first[archive]);
   assertConversionCopy(copy,owner,initial,testOnly,conversion);
   assert.equal(copiedState(copy,file,owner,requestId).ledger,initial.ledger);
   if(jsonHash(first)!==jsonHash(await evidence(directory,file,archives))||
    jsonHash(row)!==jsonHash(selected(directory,owner,requestId,sha256,testOnly)))throw mismatch();
  }
  return {status:'passed',source:testOnly?'synthetic_archive':'provider_archive',
   sourceUnchanged:true,archiveUnchanged:true,claimLedgerUnchanged:true,proof};
 }finally{rmSync(copy,{recursive:true,force:true})}
}
// Trusted in-process runner: await all browser/HTTP work and close the host
// inside exercise. Reopen only after the current host has closed. Retained
// capabilities are invalid when exercise finishes, including on failure.
export function withNativeTravelerArchiveCopy(directory,owner,requestId,sha256,exercise,options){
 if(typeof exercise!=='function')throw invalid();
 return withVerifiedCopy(directory,owner,requestId,sha256,settings=>exercise(settings),options);
}
export async function replayNativeTravelerArchive(directory,owner,requestId,sha256,{fullOptions=false,...options}={}){
 if(typeof fullOptions!=='boolean')throw invalid();
 const {proof,...integrity}=await withVerifiedCopy(directory,owner,requestId,sha256,(settings,initial,row,projection)=>runCopy(settings,initial,row,fullOptions,projection),options);
 return {...integrity,networkRequests:0,...proof};
}
function unavailable(row){
 if(row.status==='readback_error')return 'readback_error';
 if(row.status==='date_conversion_completed')return 'unsupported_contract'; // linked archive checked alongside its source
 if(row.status!=='completed')return 'not_completed';
 if(!digest(row.original?.sha256)||!uuid(row.receiptId))return 'archive_unavailable';
 if(row.review?.task!=='traveler_answer')return 'unsupported_contract';
 if(row.review.canSaveDraft!==true)return 'draft_unavailable';
 return null;
}
async function replayClaim(directory,owner,row,ordinal,testOnly,fullOptions){
 const reason=unavailable(row);
 if(reason)return {ordinal,status:['readback_error','archive_unavailable'].includes(reason)?'failed':'skipped',reason};
 try{
  const proof=await replayNativeTravelerArchive(directory,owner,row.requestId,row.original.sha256,{testOnly,fullOptions});
  return {ordinal,status:'passed',proof};
 }catch(error){
  // Do not emit a path, exception message, receipt ID or model content.
  if(error?.code==='GENERAL_NATIVE_REPLAY_SOURCE_CHANGED')return {ordinal,status:'failed',reason:'source_changed'};
  return {ordinal,status:'failed',reason:'replay_failed',phase:failurePhase(error)};
 }
}
function batchStatus(counts){
 if(counts.failed)return 'failed';
 if(counts.passed===0)return 'no_eligible';
 return counts.skipped?'partial':'passed';
}
// Stop the original host before running. Recover each owned receipt in its
// own disposable copy; never use a failed/missing receipt to generate again.
export async function replayAllNativeTravelerArchives(directory,owner,{testOnly=false,fullOptions=false}={}){
 if(typeof testOnly!=='boolean'||typeof fullOptions!=='boolean')throw invalid();
 const read=()=>readGeneralOperatorStore(directory,owner,{testOnly}).claims;
 const rows=read(),file=dbName(testOnly),before=await evidence(directory,file);
 const results=[];
 for(const [index,row] of rows.entries())results.push(await replayClaim(directory,owner,row,index+1,testOnly,fullOptions));
 if(jsonHash(before)!==jsonHash(await evidence(directory,file))||jsonHash(rows)!==jsonHash(read()))throw mismatch();
 const counts={total:rows.length,passed:0,skipped:0,failed:0};
 for(const result of results)counts[result.status]++;
 return {status:batchStatus(counts),source:testOnly?'synthetic_archive':'provider_archive',networkRequests:0,sourceLedgerUnchanged:true,counts,results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  process.umask(0o077);
  const args=process.argv.slice(2),fullOptions=args[0]==='--full-options';
  if(fullOptions)args.shift();
  const owner=process.env.RIHLA_GENERAL_OWNER_ID;
  let report;
  if(args.length===2&&args[0]==='--all'){
   report=await replayAllNativeTravelerArchives(args[1],owner,{fullOptions});
   if(report.status!=='passed')process.exitCode=1;
  }else{
   if(args.length!==3)throw invalid();
   report=await replayNativeTravelerArchive(args[0],owner,args[1],args[2],{fullOptions});
  }
  console.log(JSON.stringify(report,null,2));
 }catch(error){
  if(['GENERAL_NATIVE_REPLAY_INVALID','GENERAL_NATIVE_REPLAY_SOURCE_CHANGED'].includes(error.code))console.error(error.code);
  else console.error('GENERAL_NATIVE_REPLAY_FAILED',failurePhase(error));
  process.exitCode=1;
 }
}

