import {removalFixture} from './reference-removal-fixture.mjs';
// #643 isolated SQLite transaction proof; reuse the existing owner ledger.
// No public HTTP registration, live provider, or real traveler database.
import {generationJobAccess,generationInputFingerprint} from './generation-job-store.mjs';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';
import {partialReferenceTaskDefinition} from './reference-partial-task-definition.mjs';
import {projectPartialReferenceDraft,projectPartialReferenceTaskDraft,validatePartialReferenceDraft} from './reference-partial-draft.mjs';
import {bindDisplayAppointments,projectPartialDisplay,validateStoredDisplayPlan} from './reference-partial-display.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const invalid=()=>fail('REFERENCE_PARTIAL_RECORD_INVALID');
const stale=()=>fail('REFERENCE_PARTIAL_SAVE_STALE');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const revision=x=>Number.isSafeInteger(x)&&x>=1;
const exact=(x,keys)=>x!=null&&typeof x==='object'&&!Array.isArray(x)&&
 Object.keys(x).length===keys.length&&keys.every(key=>Object.hasOwn(x,key));
const hash=x=>generationInputFingerprint(JSON.stringify(x));
function assertMemory(db){
 const rows=db.prepare('PRAGMA database_list').all();
 if(rows.length!==1||rows[0].name!=='main'||rows[0].file!==''){throw fail('REFERENCE_PARTIAL_MEMORY_REQUIRED')}
}
// Fixture-only metadata; no production database migration. The digest is
// separate from the result body and covers its exact stored bytes.
function initializeIntegrity(db){
 if(!db.prepare('PRAGMA table_info(owned_attempts)').all().some(c=>c.name==='partial_result_fingerprint')){
  db.exec('ALTER TABLE owned_attempts ADD COLUMN partial_result_fingerprint TEXT');
 }
}
function parseResult(body,row){
 if(typeof body!=='string'||generationInputFingerprint(body)!==row.partial_result_fingerprint){throw invalid()}
 try{return JSON.parse(body)}catch{throw invalid()}
}
function contextDigest(context){
 if(!Array.isArray(context?.ownedAppointments)||!context.expectedDates){throw fail('REFERENCE_PARTIAL_CONTEXT_REQUIRED')}
 const {startDate,endDate,days}=context.expectedDates;
 if(typeof startDate!=='string'||typeof endDate!=='string'){throw fail('REFERENCE_PARTIAL_CONTEXT_REQUIRED')}
 // Include only the existing trusted protection fields, not arbitrary
 // account metadata or raw booking documents.
 const appointments=context.ownedAppointments.map(a=>[a.id,a.date,a.zone,a.title,a.place,a.start,a.durationMinutes]);
 const windows=Array.isArray(days)?days.map(d=>[d.date,d.zone,d.start,d.end]):null;
 return hash(['partial-reference-context-v1',startDate,endDate,windows,appointments]);
}
function boundContextDigest(context,taskFingerprint){
 const digest=contextDigest(context);
 return taskFingerprint===null?digest:hash(['partial-reference-task-v2',digest,taskFingerprint]);
}
function claimInput(request,digest){
 if(typeof request!=='string'||!request.trim()){throw invalid()}
 return JSON.stringify(['partial-reference-fixture-v1',request,digest]);
}
function approvalRevision(approval){
 if(!exact(approval,['saveMode','baseRevision','acceptTentativeActivities'])||
  approval.saveMode!=='draft'||approval.acceptTentativeActivities!==true||
  !revision(approval.baseRevision)||!revision(approval.baseRevision+1)){throw stale()}
 return approval.baseRevision;
}
function checkedTrip(trip,context){
 if(!exact(trip,['id','revision','referencePlan'])||!uuid(trip.id)||!revision(trip.revision)){throw invalid()}
 return {...trip,referencePlan:validatePartialReferenceDraft(trip.referencePlan,context)};
}
function recordEnvelope(record,requestId,kind){
 const saved=kind==='private_reference_trip';
 const versionKey=saved?'schemaVersion':'version';
 if(!exact(record,[versionKey,'kind','requestId','contextFingerprint','trip'])||
  record[versionKey]!== (saved?3:5)||record.kind!==kind||record.requestId!==requestId||
  typeof record.contextFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(record.contextFingerprint)||
  !exact(record.trip,['id','revision','referencePlan'])||!uuid(record.trip.id)||!revision(record.trip.revision)){throw invalid()}
 return record;
}
function checkedRecord(record,context,requestId,kind,taskFingerprint){
 recordEnvelope(record,requestId,kind);
 if(record.contextFingerprint!==boundContextDigest(context,taskFingerprint)){throw invalid()}
 return {...record,trip:checkedTrip(record.trip,context)};
}
function localDate(zone,at){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(at).map(p=>[p.type,p.value]));
 return parts.year+'-'+parts.month+'-'+parts.day;
}
function summary(trip,at){
 const {days}=trip.referencePlan,first=days[0],last=days.at(-1);
 const cities=[...new Set(days.map(d=>d.city))];
 const unverifiedLegCount=days.reduce((n,d)=>n+d.legs.filter(l=>l.status==='unverified').length,0);
 let phase='during';
 if(localDate(first.zone,at)<first.date){phase='before'}
 else if(localDate(last.zone,at)>last.date){phase='after'}
 const unknown=()=>({done:null,total:null});
 return {id:trip.id,revision:trip.revision,kind:'private_reference_trip',referencePlanVersion:3,
  readiness:'draft',unverifiedLegCount,destination:cities.join(' — '),destinationCity:cities.length===1?cities[0]:null,
  destinationCountry:null,phase,startDate:first.date,endDate:last.date,
  zone:days.every(d=>d.zone===first.zone)?first.zone:null,travelers:null,travelerParty:null,
  stages:{plan:{done:0,total:days.length},book:unknown(),link:unknown(),manage:unknown()},actionCount:0,image:null};
}
function receipt(trip){return {status:'itinerary_saved',trip:{id:trip.id,revision:trip.revision},bookingExecuted:false,readiness:'draft'}}
function transaction(db,operation){
 db.exec('BEGIN IMMEDIATE');
 try{const result=operation();db.exec('COMMIT');return result}
 catch(error){db.exec('ROLLBACK');throw error}
}

export function partialReferenceFixtureAccess(db,{ownerId,clock=Date.now,readContext,taskVersion=1,readDisplayAppointment,readDisplayEvidence}={}){
 assertMemory(db);
 if(typeof ownerId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)||typeof readContext!=='function'){
  throw fail('REFERENCE_PARTIAL_CONTEXT_REQUIRED');
 }
 if(![1,2].includes(taskVersion)){throw invalid()}
 const displayEnabled=typeof readDisplayAppointment==='function';
 if((readDisplayAppointment!==undefined&&!displayEnabled)||
  (readDisplayEvidence!==undefined&&(!displayEnabled||typeof readDisplayEvidence!=='function'))){throw invalid()}
 // The host fixes the task version, never the incoming HTTP request.
 const taskFingerprint=taskVersion===2?partialReferenceTaskDefinition().fingerprint:null;
 const project=taskVersion===2?projectPartialReferenceTaskDraft:projectPartialReferenceDraft;
 initializeIntegrity(db);
 // Opt-in fixture metadata only. The legacy format and v1/v2 readers remain
 // untouched. Older records without a display binding are not upgraded.
 db.exec(`CREATE TABLE IF NOT EXISTS partial_fixture_display_bindings(
  owner_id TEXT NOT NULL,id TEXT NOT NULL,body TEXT NOT NULL,digest TEXT NOT NULL,
  PRIMARY KEY(owner_id,id),FOREIGN KEY(owner_id,id) REFERENCES owned_attempts(owner_id,id) ON DELETE CASCADE)`)
 const bindingQuery=db.prepare('SELECT body,digest FROM partial_fixture_display_bindings WHERE owner_id=? AND id=?');
 const bindingInsert=displayEnabled?db.prepare('INSERT INTO partial_fixture_display_bindings(owner_id,id,body,digest) VALUES(?,?,?,?)'):null;
 const jobs=generationJobAccess(db,ownerId,{clock,referenceFixtures:true});
 const attempt=db.prepare("SELECT * FROM owned_attempts WHERE owner_id=? AND id=? AND input_fingerprint IS NOT NULL");
 const draft=db.prepare('SELECT body,expires_at FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const saved=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?');
 const savedIds=db.prepare('SELECT id FROM owned_trips WHERE owner_id=? ORDER BY rowid DESC');
 const pendingIds=db.prepare("SELECT id FROM owned_attempts WHERE owner_id=? AND status='draft_ready' AND input_fingerprint IS NOT NULL AND result_expires_at>? ORDER BY id");
 const finish=db.prepare("UPDATE owned_attempts SET status='draft_ready',result_trip_id=?,result_revision=1,result_expires_at=?,partial_result_fingerprint=?,resume_input=NULL,resume_expires_at=NULL,discovery_checkpoint=NULL,discovery_expires_at=NULL,review_checkpoints=NULL,inspection_checkpoints=NULL WHERE owner_id=? AND id=? AND status='started' AND input_fingerprint=? AND execution_token IS NULL AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id)");
 const put=db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)');
 const mark=db.prepare("UPDATE owned_attempts SET status='saved',result_revision=NULL,result_expires_at=NULL,partial_result_fingerprint=? WHERE owner_id=? AND id=? AND status='draft_ready' AND result_trip_id=? AND result_revision=? AND result_expires_at=? AND partial_result_fingerprint=?");
 const insert=db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)');
 const remove=db.prepare('DELETE FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 function now(){const value=clock();if(!Number.isSafeInteger(value)||value<0){throw stale()}return value}
 function context(id){const value=readContext(id);contextDigest(value);return value}
 function requireRequest(id){assertMemory(db);if(!uuid(id)){throw invalid()}}
 function scope(id,trip){return {ownerId,requestId:id,tripId:trip.id,tripRevision:trip.revision}}
 function pinDisplay(id,trip,current,digest){
  if(!displayEnabled){return}
  const bindings=bindDisplayAppointments({scope:scope(id,trip),plan:trip.referencePlan,context:current,readAppointment:readDisplayAppointment});
  if(bindings.some(binding=>binding[1]===null)){throw stale()}
  const body=JSON.stringify({taskVersion,contextFingerprint:digest,bindings});
  bindingInsert.run(ownerId,id,body,hash([ownerId,id,body]));
 }
 function displayBindings(record){
  const row=bindingQuery.get(ownerId,record.requestId);
  if(!row||row.digest!==hash([ownerId,record.requestId,row.body])){throw invalid()}
  const data=JSON.parse(row.body);
  if(data.taskVersion!==taskVersion||data.contextFingerprint!==record.contextFingerprint||!Array.isArray(data.bindings)){throw invalid()}
  const expected=record.trip.referencePlan.days.flatMap(day=>day.visits.filter(v=>v.kind==='protected').map(v=>v.id));
  if(data.bindings.length!==expected.length||data.bindings.some((binding,i)=>
   !Array.isArray(binding)||binding.length!==2||binding[0]!==expected[i]||!(binding[1]===null||revision(binding[1])))){throw invalid()}
  return data.bindings;
 }
 function display(record,current,isSaved,includeEvidence=true){
  const plan=validateStoredDisplayPlan(record.trip.referencePlan);
  return projectPartialDisplay({scope:scope(record.requestId,record.trip),plan,context:current,bindings:displayBindings(record),
   contextMatches:record.contextFingerprint===boundContextDigest(current,taskFingerprint),saved:isSaved,
   readAppointment:readDisplayAppointment,readEvidence:includeEvidence?readDisplayEvidence:undefined,at:now()});
 }
 function assertRawDisplay(record,current,isSaved){
  // No raw read/save path may bypass an opt-in binding, even through a second
  // legacy accessor to the same isolated database. Legacy rows remain valid
  // only with the original non-display accessor.
  if(!displayEnabled){
   if(bindingQuery.get(ownerId,record.requestId)){throw invalid()}
   return;
  }
  const view=display(record,current,isSaved,false);
  if(!view.save.canSaveDraft&&view.save.reason!=='already_saved'){throw invalid()}
 }
 function claim(id,request){
  requireRequest(id);
  return jobs.claimGenerationJob(id,claimInput(request,boundContextDigest(context(id),taskFingerprint)));
 }
 function complete(id,{tripId,request,response}){
  requireRequest(id);if(!uuid(tripId)||id===tripId){throw invalid()}
  return transaction(db,()=>{
   const current=context(id),digest=boundContextDigest(current,taskFingerprint),row=attempt.get(ownerId,id);
   const fingerprint=generationInputFingerprint(claimInput(request,digest));
   if(row?.status!=='started'||row.input_fingerprint!==fingerprint){throw stale()}
   const expiresAt=row.created_at+GENERATION_LIMITS.ttlMinutes*60000;
   if(expiresAt<=now()){throw stale()}
   const referencePlan=project({response,ownedAppointments:current.ownedAppointments,expectedDates:current.expectedDates});
   const trip={id:tripId,revision:1,referencePlan};
   const body=JSON.stringify({version:5,kind:'reference_partial_draft_fixture',requestId:id,contextFingerprint:digest,trip});
   if(finish.run(tripId,expiresAt,generationInputFingerprint(body),ownerId,id,fingerprint).changes!==1){throw stale()}
   put.run(ownerId,id,expiresAt,body);
   pinDisplay(id,trip,current,digest);
   return {trip:structuredClone(trip),expiresAt};
  });
 }
 function readPending(id,row,current){
  const body=draft.get(ownerId,id);
  if(!body||row.result_expires_at!==body.expires_at||body.expires_at<=now()){return null}
  const record=checkedRecord(parseResult(body.body,row),current,id,'reference_partial_draft_fixture',taskFingerprint);
  if(record.trip.id!==row.result_trip_id||record.trip.revision!==row.result_revision){throw invalid()}
  assertRawDisplay(record,current,false);
  return record;
 }
 function readSaved(id,row,current){
  const stored=saved.get(ownerId,row.result_trip_id);
  if(!stored){return null}
  const record=checkedRecord(parseResult(stored.body,row),current,id,'private_reference_trip',taskFingerprint);
  if(record.trip.id!==stored.id||record.trip.revision!==stored.revision){throw invalid()}
  assertRawDisplay(record,current,true);
  return record;
 }
 function recover(id){
  requireRequest(id);
  return transaction(db,()=>{
   const row=attempt.get(ownerId,id);
   if(!row){return null}
   const current=context(id);
   if(row.status==='saved'){const record=readSaved(id,row,current);return record?{status:'saved',trip:record.trip}:null}
   if(row.status!=='draft_ready'){return {status:'unknown_outcome'}}
   const record=readPending(id,row,current);
   if(!record){
    if(row.result_expires_at<=now()){remove.run(ownerId,id)}
    return null;
   }
   return {status:'draft_ready',trip:record.trip,expiresAt:row.result_expires_at};
  });
 }
 function commitSave(id,base,row,current){
  const record=readPending(id,row,current);
  if(!record||record.trip.revision!==base){throw stale()}
  const trip={...record.trip,revision:base+1};
  const stored={schemaVersion:3,kind:'private_reference_trip',requestId:id,contextFingerprint:record.contextFingerprint,trip};
  const body=JSON.stringify(stored);
  insert.run(trip.id,ownerId,trip.revision,body);
  if(mark.run(generationInputFingerprint(body),ownerId,id,trip.id,base,row.result_expires_at,row.partial_result_fingerprint).changes!==1||remove.run(ownerId,id).changes!==1){throw stale()}
  return receipt(trip);
 }
 function saveDraft(id,approval){
  requireRequest(id);const base=approvalRevision(approval);
  return transaction(db,()=>{
   const row=attempt.get(ownerId,id);
   if(!row){throw stale()}
   const current=context(id);
   if(row.status==='saved'){
    const record=readSaved(id,row,current);
    // Initial generation always publishes draft 1 and first save 2.
    // Later edits have their own receipts and cannot acknowledge a new save.
    if(!record||base!==1||record.trip.revision<2){throw stale()}
    return receipt({id:record.trip.id,revision:2});
   }
   if(row.status!=='draft_ready'){throw stale()}
   return commitSave(id,base,row,current);
  });
 }
 // Independent read-only projection; it never falls back to the legacy
 // raw model on context change. The exact stored record/digest is checked
 // before consulting current authorized facts. No reads outside owner scope.
 function displayRecord(requestId,tripId,requestedRevision){
  let row,stored,kind;
  if(requestId===undefined){
   stored=saved.get(ownerId,tripId);
   if(!stored){return null}
   try{requestId=JSON.parse(stored.body)?.requestId}catch{throw invalid()}
   requireRequest(requestId);
  }
  row=attempt.get(ownerId,requestId);
  if(!row||row.result_trip_id!==tripId){return null}
  if(row.status==='saved'){
   stored=saved.get(ownerId,tripId);
   if(!stored||stored.revision!==requestedRevision){return null}
   kind='private_reference_trip';
  }else{
   if(row.status!=='draft_ready'||row.result_revision!==requestedRevision||row.result_expires_at<=now()){return null}
   stored=draft.get(ownerId,requestId);
   if(!stored||stored.expires_at!==row.result_expires_at){return null}
   kind='reference_partial_draft_fixture';
  }
  const record=recordEnvelope(parseResult(stored.body,row),requestId,kind);
  if(record.trip.id!==tripId||record.trip.revision!==requestedRevision){throw invalid()}
  return {record,isSaved:kind==='private_reference_trip'};
 }
 function readPartial({requestId,tripId,revision:requestedRevision}={}){
  requireRequest(tripId);
  if(requestId!==undefined){requireRequest(requestId)}
  if(!revision(requestedRevision)||!displayEnabled){throw invalid()}
  return transaction(db,()=>{
   const result=displayRecord(requestId,tripId,requestedRevision);
   return result?display(result.record,context(result.record.requestId),result.isSaved):null;
  });
 }
 // Only the dedicated partial fixture calls these readers. A legacy or
 // inconsistent row fails closed rather than being dropped from the list.
 function snapshot(tripId,editing=false){
  const stored=saved.get(ownerId,tripId);
  if(!stored){return null}
  let raw;
  try{raw=JSON.parse(stored.body)}catch{throw invalid()}
  const id=raw?.requestId;
  if(!uuid(id)){throw invalid()}
  const row=attempt.get(ownerId,id);
  if(row?.status!=='saved'||row.result_trip_id!==tripId){throw invalid()}
  const parsed=parseResult(stored.body,row);
  const current=context(id);
  if(editing&&parsed.contextFingerprint!==boundContextDigest(current,taskFingerprint)){
   throw fail('CONTEXT_CHANGED');
  }
  const record=checkedRecord(parsed,current,id,'private_reference_trip',taskFingerprint);
  if(record.trip.id!==stored.id||record.trip.revision!==stored.revision){throw invalid()}
  assertRawDisplay(record,current,true);
  return {record,trip:record.trip,context:current,hash:row.partial_result_fingerprint};
 }
 function checkedModel(tripId){
  const base=snapshot(tripId);
  return base?{kind:'private_reference_trip',...base.trip}:null;
 }
 function commitRemoval(base,referencePlan){
  const trip={...base.trip,revision:base.trip.revision+1,referencePlan};
  const body=JSON.stringify({...base.record,trip});
  const changed=db.prepare('UPDATE owned_trips SET body=?,revision=? WHERE owner_id=? AND id=? AND revision=?')
   .run(body,trip.revision,ownerId,trip.id,base.trip.revision);
  if(changed.changes!==1)throw fail('REVISION_CONFLICT');
  const marked=db.prepare("UPDATE owned_attempts SET partial_result_fingerprint=? WHERE owner_id=? AND id=? AND status='saved' AND result_trip_id=? AND partial_result_fingerprint=?")
   .run(generationInputFingerprint(body),ownerId,base.record.requestId,trip.id,base.hash);
  if(marked.changes!==1)throw invalid();
 }
 function readModel(tripId){
  requireRequest(tripId);
  return transaction(db,()=>checkedModel(tripId));
 }
 function models(){return savedIds.all(ownerId).map(row=>checkedModel(row.id))}
 function displaySummary(tripId,at){
  const stored=saved.get(ownerId,tripId);
  const result=stored&&displayRecord(undefined,tripId,stored.revision);
  if(!result?.isSaved){throw invalid()}
  // Summaries contain only the trip identity/dates/cities, not appointment
  // facts. Validate the same display binding but do not expose the raw model.
  display(result.record,context(result.record.requestId),true,false);
  return summary(result.record.trip,at);
 }
 function list(){
  assertMemory(db);
  return transaction(db,()=>{
   const at=now();
   if(displayEnabled){return savedIds.all(ownerId).map(row=>displaySummary(row.id,at))}
   return models().map(trip=>summary(trip,at));
  });
 }
 // An internal projection of the synthetic owner snapshot, not the public
 // account export contract. Recheck each context; never export fingerprints.
 function exportSnapshot(){
  assertMemory(db);
  return transaction(db,()=>{
   const at=now(),trips=models(),generationDrafts=[];
   for(const {id} of pendingIds.all(ownerId,at)){
    const row=attempt.get(ownerId,id),record=readPending(id,row,context(id));
    if(!record){throw invalid()}
    const {referencePlan,...trip}=record.trip;
    generationDrafts.push({requestId:id,expiresAt:new Date(row.result_expires_at).toISOString(),trip,referencePlan});
   }
   return {trips,generationDrafts};
  });
 }
 const removals=removalFixture({db,owner:ownerId,uuid,now,snapshot:id=>snapshot(id,true),commit:commitRemoval,
  owns:id=>Boolean(saved.get(ownerId,id)),transaction:fn=>{assertMemory(db);return transaction(db,fn)}});
 return Object.freeze({claim,complete,recover,saveDraft,readModel,list,exportSnapshot,removals,
  ...(displayEnabled?{readPartial}:{})});
}
