import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSessions} from '../server/account-sessions.mjs';
import {generationJobAccess,purgeExpiredGenerationDrafts,generationDraftsForExport} from '../server/generation-job-store.mjs';
import {referencePrivacyProjectionAccess} from '../server/reference-privacy-projection.mjs';
import {ownedTripRecordReader} from '../server/owned-trip-record-reader.mjs';
import {referenceFixtureApprovalAccess} from '../server/reference-fixture-approval.mjs';
import {referenceFixtureSummaries} from '../server/reference-journey-envelopes.mjs';
import {eraseFixtureOwnerRows,fixtureErasureTransaction,verifyFixtureErasureSchema} from '../server/privacy-delete-runner.mjs';
import {wholeReferenceLedgerAccess} from '../server/reference-whole-journey-ledger.mjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {runProjectedWholeReferenceFixture} from '../server/reference-whole-journey-projection.mjs';

const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const id=example.input.requestId,tripId=example.draft.trip.id;
const secondTripId='33333333-3333-4333-8333-333333333333';
const now=Date.parse('2026-12-18T10:00:00Z');
const approval={saveMode:'planning',baseRevision:1,acceptTentativeActivities:true};
const stale={code:'REFERENCE_APPROVAL_STALE'};
const makeProjected=()=>({status:'conditional_draft',journey:structuredClone(example.draft.journey),pending:[]});
const makeContext=()=>({input:structuredClone(example.input),ownedAppointments:[]});
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-whole-ledger-')),path=join(dir,'db.sqlite');
 let at=now,ctx=makeContext(),db=new DatabaseSync(path);
 const base=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at});
 const sessions=openSessions(path);
 sessions.close();
 const clock=()=>at;
 const access=(ownerId='owner_A')=>wholeReferenceLedgerAccess(db,{ownerId,clock,referenceFixtures:true,readContext:()=>ctx});
 function reopen(){db.close();db=new DatabaseSync(path);return access()}
 function complete(a=access(),tid=tripId,projected=makeProjected()){
  assert.equal(a.claim(id).created,true);
  return a.complete(id,{tripId:tid,projected});
 }
 t.after(()=>{db.close();base.close();rmSync(dir,{recursive:true,force:true})});
 return {access,base,reopen,complete,clock,get db(){return db},setContext:value=>{ctx=value},expire:atValue=>{at=atValue}};
}
const ack=draft=>({tripId,approval,expectedFingerprint:draft.snapshotFingerprint});
function legacyPlan(){
 const j=structuredClone(example.draft.journey),{referencePlan}=j;
 referencePlan.version=1;
 for(const day of referencePlan.days){
  for(const leg of day.legs){delete leg.cost;delete leg.costEvidence;delete leg.alternatives}
 }
 return referencePlan;
}

test('real SQLite ledger restores the complete draft and saved trip after reopening, with exactly one approval',t=>{
 const f=setup(t),a=f.access(),draft=f.complete(a);
 assert.equal(draft.status,'itinerary_draft');
 assert.equal(a.claim(id).created,false);
 assert.throws(()=>a.complete(id,{tripId,projected:makeProjected()}),{code:'GENERATION_LEDGER_CONFLICT'});
 const reopened=f.reopen();
 assert.deepEqual(reopened.recover(id),draft);
 assert.deepEqual(reopened.approve(id,ack(draft)),{status:'itinerary_saved',trip:{id:tripId,revision:2},bookingExecuted:false});
 const saved=f.reopen();
 assert.deepEqual(saved.recover(id),{status:'saved',requestId:id,tripId,revision:2});
 assert.deepEqual(saved.approve(id,ack(draft)),{status:'itinerary_saved',trip:{id:tripId,revision:2},bookingExecuted:false});
 assert.deepEqual(saved.get(tripId),example.saved);
 assert.deepEqual(saved.list(),[example.saved]);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_attempts').get().n,1);
 assert.throws(()=>saved.approve(id,{...ack(draft),expectedFingerprint:'wrong'}),stale);
});

test('owner A and B may share request identifiers but never drafts, receipts or trips',t=>{
 const f=setup(t),a=f.access(),b=f.access('owner_B'),draft=f.complete(a);
 assert.equal(b.recover(id),null);
 assert.equal(b.get(tripId),null);
 assert.throws(()=>b.approve(id,ack(draft)),stale);
 const other=f.complete(b,secondTripId);
 assert.deepEqual(other.trip,{id:secondTripId,revision:1});
 assert.throws(()=>b.approve(id,ack(draft)),stale);
 a.approve(id,ack(draft));
 assert.deepEqual(b.list(),[]);
 assert.deepEqual(a.list(),[example.saved]);
 assert.equal(b.get(tripId),null);
 assert.equal(b.recover(id).trip.id,secondTripId);
});

test('changed trusted request or protected appointment invalidates approval but not the stored preview',t=>{
 const f=setup(t),a=f.access(),ctx=makeContext(),projected=makeProjected();
 const day=projected.journey.referencePlan.days[0],visit=day.visits[0];
 ctx.input.planning={zone:day.zone};
 ctx.input.fixedAppointments=[{date:day.date,title:visit.title,place:visit.place.name,start:visit.start,duration:visit.durationMinutes}];
 ctx.ownedAppointments=referenceWholeInput(ctx.input).ownedAppointments;
 visit.kind='protected';visit.protectedActivityId=ctx.ownedAppointments[0].id;
 f.setContext(ctx);
 const draft=f.complete(a,tripId,projected);
 const changed=structuredClone(ctx);
 changed.input.fixedAppointments[0].start+=1;
 changed.ownedAppointments=referenceWholeInput(changed.input).ownedAppointments;
 f.setContext(changed);
 assert.equal(a.recover(id).canApprove,false);
 assert.deepEqual(a.recover(id).journey,draft.journey);
 assert.throws(()=>a.approve(id,ack(draft)),stale);
 assert.throws(()=>a.claim(id),{code:'GENERATION_REQUEST_ID_REUSED'});
 f.setContext(ctx);
 assert.equal(a.recover(id).canApprove,true);
 a.approve(id,ack(draft));
 assert.deepEqual(a.get(tripId).journey,projected.journey);
});

test('unknown outcome, changed claim and review-needed result never cause another execution or save',t=>{
 const f=setup(t),a=f.access();
 assert.equal(a.claim(id).created,true);
 assert.equal(a.claim(id).created,false);
 assert.deepEqual(a.recover(id),{status:'unknown_outcome',requestId:id});
 assert.throws(()=>a.complete(id,{tripId,projected:{status:'review_needed',candidate:makeProjected().journey}}),{code:'GENERATION_LEDGER_CONFLICT'});
 const other=makeContext();other.input.travelers.adults+=1;f.setContext(other);
 assert.throws(()=>a.complete(id,{tripId,projected:makeProjected()}),stale);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
});

test('save write failure rolls back both receipt state and exact temporary snapshot',t=>{
 const f=setup(t),a=f.access(),draft=f.complete(a);
 f.db.exec("CREATE TRIGGER whole_save_failure BEFORE INSERT ON owned_trips BEGIN SELECT RAISE(ABORT,'whole_save_failure'); END");
 assert.throws(()=>a.approve(id,ack(draft)),/whole_save_failure/);
 assert.deepEqual(a.recover(id),draft);
 assert.equal(a.get(tripId),null);
 f.db.exec('DROP TRIGGER whole_save_failure');
 assert.throws(()=>a.approve(id,{...ack(draft),approval:{...approval,baseRevision:2}}),stale);
 a.approve(id,ack(draft));
 assert.deepEqual(a.get(tripId),example.saved);
});

test('existing expiry and export references apply without copying temporary journey bodies',t=>{
 const f=setup(t),a=f.access(),draft=f.complete(a);
 const b=referencePrivacyProjectionAccess(f.db,{ownerId:'owner_B',referenceFixtures:true});
 const p=referencePrivacyProjectionAccess(f.db,{ownerId:'owner_A',referenceFixtures:true});
 const refs=p.capture(now);
 assert.equal(refs.drafts.length,1);
 assert.ok(!JSON.stringify(refs).includes('travelSegments'));
 assert.deepEqual(b.read(refs,now).generationDrafts,[]);
 assert.deepEqual(p.read(refs,now).generationDrafts,[{requestId:id,expiresAt:draft.expiresAt,trip:draft.trip,journey:draft.journey}]);
 const exportReceipt=f.base.generatePrivacyExport({kind:'export',confirm:true});
 assert.throws(()=>f.base.readPrivacyExport(exportReceipt.id),{code:'REFERENCE_PRIVACY_EXPORT_CONTRACT_REQUIRED'});
 const expiry=Date.parse(draft.expiresAt);
 f.expire(expiry);
 assert.equal(a.recover(id),null);
 assert.throws(()=>a.approve(id,ack(draft)),stale);
 assert.deepEqual(p.read(refs,expiry).generationDrafts,[]);
 assert.equal(purgeExpiredGenerationDrafts(f.db,expiry),1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
});

test('legacy native and whole readers remain distinct, shared row reader and private export preserve both',t=>{
 const f=setup(t),a=f.access(),draft=f.complete(a);
 const jobs=generationJobAccess(f.db,'owner_A',{clock:f.clock,referenceFixtures:true});
 assert.throws(()=>jobs.readGenerationDraft(id),{code:'REFERENCE_DRAFT_REQUIRES_REFERENCE_READER'});
 assert.throws(()=>jobs.claimGenerationFocusedGap(id,1,'a'.repeat(64)),{code:'REFERENCE_DRAFT_REQUIRES_REFERENCE_READER'});
 assert.throws(()=>jobs.readReferenceGenerationFixture(id),{code:'REFERENCE_DRAFT_SNAPSHOT_INVALID'});
 const p=referencePrivacyProjectionAccess(f.db,{ownerId:'owner_A',referenceFixtures:true}),refs=p.capture(now);
 a.approve(id,ack(draft));
 const otherId='44444444-4444-4444-8444-444444444444';
 jobs.claimGenerationJob(otherId,'native reference v1');
 const expiresAt=Date.parse(draft.expiresAt);
 const legacy=jobs.completeReferenceGenerationFixture(otherId,{tripId:secondTripId,revision:1,expiresAt,draft:{referencePlan:legacyPlan()}});
 const nativeApprove=referenceFixtureApprovalAccess(f.db,{ownerId:'owner_A',clock:f.clock,referenceFixtures:true});
 nativeApprove.approve(otherId,{approval,ownedAppointments:[],expectedFingerprint:legacy.snapshotFingerprint});
 assert.throws(()=>nativeApprove.get(tripId),{code:'REFERENCE_TRIP_RECORD_INVALID'});
 const reader=ownedTripRecordReader(f.db,'owner_A');
 assert.equal(reader.read(tripId).schemaVersion,4);
 assert.equal(reader.read(secondTripId).schemaVersion,2);
 assert.throws(()=>reader.legacy(tripId),{code:'REFERENCE_TRIP_REQUIRES_NATIVE_READER'});
 assert.deepEqual(referenceFixtureSummaries(f.db,{ownerId:'owner_A',now,referenceFixtures:true}).map(x=>x.id),[secondTripId]);
 assert.deepEqual(a.list(),[example.saved]);
 assert.deepEqual(p.read(refs,now).generationDrafts,[]);
 assert.equal(p.savedTrips().length,2);
 assert.equal(f.base.exportTravelSnapshot().trips.length,2);
 assert.throws(()=>f.base.generatePrivacyExport({kind:'export',confirm:true}),{code:'REFERENCE_PRIVACY_EXPORT_CONTRACT_REQUIRED'});
});

test('existing account erasure removes whole drafts and saved records without touching another owner',t=>{
 const f=setup(t),a=f.access(),b=f.access('owner_B'),draft=f.complete(a);
 const other=f.complete(b,secondTripId);
 a.approve(id,ack(draft));
 verifyFixtureErasureSchema(f.db);
 fixtureErasureTransaction(f.db,()=>eraseFixtureOwnerRows(f.db,'owner_A'));
 assert.equal(a.get(tripId),null);
 assert.equal(a.recover(id),null);
 assert.deepEqual(b.recover(id),other);
 assert.equal(generationDraftsForExport(f.db,'owner_B',now).length,1);
 fixtureErasureTransaction(f.db,()=>eraseFixtureOwnerRows(f.db,'owner_B'));
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_attempts').get().n,0);
});

// Convert the contract's synthetic projection back into model claims for an
// independent end-to-end fixture, not a live provider or a second planner.
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
function claimValue(value){
 if(Array.isArray(value))return value.map(item=>claimValue(item));
 if(value===null||typeof value!=='object')return value;
 if(Object.hasOwn(value,'verification'))return {basis:value.basis,citations:[]};
 return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='fetchedAt').map(([key,item])=>[key,claimValue(item)]));
}
function rawPlan(){
 const source=structuredClone(example.draft.journey),proposal=['origin','bookingStatus','protectedBookingId'];
 const journey=omit(source,['version','startDate','endDate','travelers','referencePlan','bookingExecuted']);
 journey.travelSegments=journey.travelSegments.map(segment=>omit(segment,proposal));
 journey.lodging=journey.lodging.map(group=>({...omit(group,['selection']),options:group.options.map(option=>omit(option,[...proposal,'sourceIds']))}));
 const days=source.referencePlan.days.map(day=>({...day,visits:day.visits.map(visit=>omit(visit,['readiness'])),
  legs:day.legs.map(leg=>omit(leg,['cost','costEvidence','alternatives']))}));
 return claimValue({schemaVersion:3,result:'plan',days,question:null,journey});
}
test('synthetic task transport to projection to actual durable ledger preserves selected and alternative options',async t=>{
 const f=setup(t),a=f.access(),raw=rawPlan();
 raw.journey.lodging[0].options[0].name='Unique synthetic lodging from model';
 let calls=0;
 assert.equal(a.claim(id).created,true);
 const projected=await runProjectedWholeReferenceFixture(example.input,{readOwnedAppointments:()=>[],
  fetcher:async()=>{calls+=1;return {ok:true,json:async()=>({status:'completed',output:[{type:'message',
   content:[{type:'output_text',text:JSON.stringify(raw)}]}]})}}});
 assert.equal(projected.status,'conditional_draft');
 const draft=a.complete(id,{tripId,projected});
 a.approve(id,ack(draft));
 const saved=f.reopen().get(tripId);
 assert.equal(calls,1);
 assert.deepEqual(saved.journey,projected.journey);
 assert.equal(saved.journey.lodging[0].options[0].name,'Unique synthetic lodging from model');
});

// A real two-visit day with a separately owned fixed appointment. The
// itinerary stays otherwise byte-equivalent to the whole-journey example.
function editSample(f,{transit=false,early=false,hotel=false}={}){
 const projected=makeProjected(),ctx=makeContext(),day=projected.journey.referencePlan.days[1];
 const flexible=day.visits[0],first=day.legs[0],last=day.legs[1];
 flexible.durationMinutes=60;
 const fixed={...structuredClone(flexible),id:'d2-fixed',title:'موعد محمي',kind:'protected',start:900,durationMinutes:60};
 ctx.input.planning={zone:day.zone};
 ctx.input.fixedAppointments=[{date:day.date,title:fixed.title,place:fixed.place.name,start:fixed.start,duration:fixed.durationMinutes}];
 ctx.ownedAppointments=referenceWholeInput(ctx.input).ownedAppointments;
 fixed.protectedActivityId=ctx.ownedAppointments[0].id;
 day.visits.push(fixed);
 const middle={...structuredClone(last),id:'d2-middle',fromId:flexible.id,toId:fixed.id,
  mode:transit?'transit':'walk',durationMinutes:20,departAt:'2026-12-23T11:00:00+01:00',arriveAt:'2026-12-23T11:20:00+01:00'};
 last.fromId=fixed.id;
 if(early){
  flexible.start=660;first.mode='walk';first.departAt='2026-12-23T10:00:00+01:00';first.arriveAt='2026-12-23T11:00:00+01:00';
  middle.departAt='2026-12-23T12:00:00+01:00';middle.arriveAt='2026-12-23T12:20:00+01:00';
 }
 day.legs=[first,middle,last];
 if(hotel){
  const option=projected.journey.lodging[0].chosenOptionId;
  const transfer={...structuredClone(first),id:'hotel-to-visit',fromId:option,mode:'walk',
   departAt:'2026-12-23T09:40:00+01:00',durationMinutes:20};
  Object.assign(first,{toId:option,arriveAt:'2026-12-23T09:30:00+01:00',durationMinutes:30});
  day.legs.splice(1,0,transfer);
 }
 f.setContext(ctx);
 const a=f.access(),draft=f.complete(a,tripId,projected);
 a.approve(id,ack(draft));
 return {a,ctx,projected,draft,command:{tripId,baseRevision:2,activityId:flexible.id,proposedStart:720}};
}
const editStale={code:'REFERENCE_EDIT_STALE'};
test('saved visit preview and approval change only the same owned trip, target visit and affected flexible leg',t=>{
 const f=setup(t),{a,command,projected,draft}=editSample(f),before=a.get(tripId);
 const preview=a.previewVisitEdit(command);
 assert.equal(preview.status,'visit_edit_preview');
 assert.equal(preview.impact.nextProtected,true);
 assert.equal(preview.impact.gapMinutes,100);
 assert.equal(preview.impact.openingHoursVerified,false);
 assert.deepEqual(preview.impact.legs.map(leg=>leg.changed),[false,true]);
 assert.deepEqual(a.get(tripId),before,'preview is read only');
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 const reopened=f.reopen();
 const receipt=reopened.approveVisitEdit(command,preview.previewFingerprint);
 assert.deepEqual(receipt,{status:'visit_edit_saved',trip:{id:tripId,revision:3},activityId:command.activityId,
  proposedStart:720,bookingExecuted:false});
 const expected=structuredClone(projected.journey),day=expected.referencePlan.days[1];
 day.visits[0].start=720;
 day.legs[1].departAt='2026-12-23T12:00:00Z';
 day.legs[1].arriveAt='2026-12-23T12:20:00Z';
 const saved=f.reopen();
 assert.deepEqual(saved.get(tripId),{kind:'private_reference_trip',id:tripId,revision:3,journey:expected});
 assert.deepEqual(saved.list(),[saved.get(tripId)]);
 assert.deepEqual(saved.recover(id),{status:'saved',requestId:id,tripId,revision:3});
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_attempts').get().n,1);
 assert.throws(()=>saved.approveVisitEdit(command,preview.previewFingerprint),editStale);
 assert.throws(()=>saved.approve(id,ack(draft)),stale);
});
test('edit rejects wrong owner, protected visit, overlaps, altered command, stale revision and context at approval',t=>{
 const f=setup(t),{a,ctx,command}=editSample(f),before=a.get(tripId),b=f.access('owner_B');
 const preview=a.previewVisitEdit(command);
 for(const altered of [{...command,proposedStart:600},{...command,activityId:'unknown'},{...command,dayId:'d2'}]){
  assert.throws(()=>a.previewVisitEdit(altered),{code:'REFERENCE_EDIT_INVALID'});
 }
 assert.throws(()=>b.previewVisitEdit(command),{code:'REFERENCE_EDIT_NOT_FOUND'});
 assert.throws(()=>b.approveVisitEdit(command,preview.previewFingerprint),{code:'REFERENCE_EDIT_NOT_FOUND'});
 assert.throws(()=>a.previewVisitEdit({...command,activityId:'d2-fixed'}),{code:'REFERENCE_EDIT_PROTECTED'});
 for(const start of [550,830])assert.throws(()=>a.previewVisitEdit({...command,proposedStart:start}),{code:'REFERENCE_EDIT_WINDOW_CONFLICT'});
 assert.throws(()=>a.previewVisitEdit({...command,baseRevision:3}),editStale);
 assert.throws(()=>a.approveVisitEdit({...command,proposedStart:730},preview.previewFingerprint),editStale);
 assert.throws(()=>a.approveVisitEdit(command,'different'),editStale);
 const changed=structuredClone(ctx);changed.input.fixedAppointments[0].start+=1;
 changed.ownedAppointments=referenceWholeInput(changed.input).ownedAppointments;
 f.setContext(changed);
 assert.throws(()=>a.approveVisitEdit(command,preview.previewFingerprint),stale);
 assert.deepEqual(a.get(tripId),before);
});
test('moving a timetable-dependent leg is not silently treated as a confirmed new departure',t=>{
 const f=setup(t),{a,command}=editSample(f,{transit:true}),before=a.get(tripId);
 assert.throws(()=>a.previewVisitEdit(command),{code:'REFERENCE_EDIT_TRANSPORT_REVIEW'});
 assert.deepEqual(a.get(tripId),before);
});
test('transactional edit failure does not partially change the trip and later approval still works',t=>{
 const f=setup(t),{a,command}=editSample(f),before=a.get(tripId),preview=a.previewVisitEdit(command);
 f.db.exec("CREATE TRIGGER reject_whole_edit BEFORE UPDATE ON owned_trips BEGIN SELECT RAISE(ABORT,'whole_edit_failure'); END");
 assert.throws(()=>a.approveVisitEdit(command,preview.previewFingerprint),/whole_edit_failure/);
 assert.deepEqual(a.get(tripId),before);
 f.db.exec('DROP TRIGGER reject_whole_edit');
 assert.equal(a.approveVisitEdit(command,preview.previewFingerprint).trip.revision,3);
});
test('earlier local edit moves only the incoming flexible leg when the outgoing leg still fits',t=>{
 const f=setup(t),{a,command,projected}=editSample(f,{early:true});
 const earlier={...command,proposedStart:630},preview=a.previewVisitEdit(earlier);
 assert.deepEqual(preview.impact.legs.map(leg=>leg.changed),[true,false]);
 a.approveVisitEdit(earlier,preview.previewFingerprint);
 const expected=structuredClone(projected.journey),day=expected.referencePlan.days[1];
 day.visits[0].start=630;
 day.legs[0].departAt='2026-12-23T08:30:00Z';
 day.legs[0].arriveAt='2026-12-23T09:30:00Z';
 assert.deepEqual(a.get(tripId).journey,expected);
});

test('first flexible visit after the selected hotel retains both inbound stages and the protected visit on reopen',t=>{
 const f=setup(t),{a,command}=editSample(f,{hotel:true});
 const before=a.get(tripId),preview=a.previewVisitEdit(command);
 assert.equal(preview.impact.nextProtected,true);
 assert.deepEqual(preview.impact.legs.map(l=>[l.id,l.changed]),[['hotel-to-visit',false],['d2-middle',true]]);
 assert.deepEqual(a.get(tripId),before);
 const reopened=f.reopen();
 assert.throws(()=>reopened.approveVisitEdit({...command,proposedStart:735},preview.previewFingerprint),editStale);
 reopened.approveVisitEdit(command,preview.previewFingerprint);
 const expected=structuredClone(before);
 expected.revision++;
 const day=expected.journey.referencePlan.days[1];
 day.visits[0].start=720;
 day.legs[2].departAt='2026-12-23T12:00:00Z';
 day.legs[2].arriveAt='2026-12-23T12:20:00Z';
 assert.deepEqual(f.reopen().get(tripId),expected);
});

test('an earlier visit cannot take time from the hotel stop, move fixed transport or overlap the appointment',t=>{
 const f=setup(t),{a,command}=editSample(f,{hotel:true,transit:true}),before=a.get(tripId);
 const preview=proposedStart=>a.previewVisitEdit({...command,proposedStart});
 assert.throws(()=>preview(595),{code:'REFERENCE_EDIT_WINDOW_CONFLICT'});
 assert.throws(()=>preview(720),{code:'REFERENCE_EDIT_TRANSPORT_REVIEW'});
 assert.throws(()=>preview(855),{code:'REFERENCE_EDIT_WINDOW_CONFLICT'});
 assert.deepEqual(a.get(tripId),before);
});
