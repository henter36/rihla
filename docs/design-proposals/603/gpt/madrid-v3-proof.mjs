// #603 proposal only. From the repository root after npm run build:
// node --test docs/design-proposals/603/gpt/madrid-v3-proof.mjs
// Synthetic projection and validation. SQLite in memory only. No HTTP or provider calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {referencePlanTaskDefinition} from '../../../../server/reference-plan-task-definition.mjs';

import {projectPartialReferenceDraft,validatePartialReferenceDraft} from '../../../../server/reference-partial-draft.mjs';

const sample=JSON.parse(readFileSync(new URL('../../../../contracts/examples/proposed/reference-partial-schedule-v3.json',import.meta.url),'utf8'));
const {ownedAppointments}=sample;
const expectedDates={startDate:'2026-12-22',endDate:'2026-12-23'};
const context={ownedAppointments,expectedDates};
function rawClaim(value){
 if(Array.isArray(value)){return value.map(item=>rawClaim(item))}
 if(value===null||typeof value!=='object'){return value}
 if(Object.hasOwn(value,'verification')){return {basis:value.basis,citations:[]}}
 return Object.fromEntries(Object.entries(value).filter(([key])=>!['readiness','transitionStatus'].includes(key))
  .map(([key,item])=>[key,rawClaim(item)]));
}
function rawPlan(){
 const days=sample.draft.referencePlan.days.map(day=>rawClaim({...day,legs:day.legs.filter(l=>l.status!=='unverified')}));
 return {schemaVersion:1,result:'plan',days,question:null};
}
function response(value){
 const {task,strategy,version,fingerprint}=referencePlanTaskDefinition();
 return {identity:{task,strategy,version,fingerprint},raw:{status:'completed',output:[{type:'message',
  content:[{type:'output_text',text:JSON.stringify(value)}]}]}};
}
const project=(raw=rawPlan(),extra={})=>projectPartialReferenceDraft({response:response(raw),...context,...extra});

const before=project(),raw=rawPlan(),day=raw.days[1];
day.visits.shift();day.legs=day.legs.slice(2);
const after=project(raw);

function assertRemoval(candidate){
 assert.deepEqual(validatePartialReferenceDraft(candidate,context),candidate);
 const [first,second]=candidate.days;
 assert.equal(candidate.readiness,'draft');
 assert.equal(candidate.days.length,2);
 assert.deepEqual(first,before.days[0]);
 assert.equal(first.visits.find(v=>v.id==='v3').start,870);
 const prior=before.days[1];
 assert.deepEqual(prior.visits.map(v=>v.id),['v5','v6']);
 const [gap,back]=second.legs;
 assert.deepEqual(second,{...prior,visits:[prior.visits[1]],legs:[gap,prior.legs[2]],transitionStatus:'unverified'});
 assert.equal(back.fromId,'v6');
 assert.equal(back.toId,'d2:end');
 assert.deepEqual(gap,{id:gap.id,fromId:'d2:start',toId:'v6',status:'unverified',
  mode:null,departAt:null,arriveAt:null,durationMinutes:null,reason:'missing_leg'});
 assert.equal(candidate.issues.length,2);
 assert.deepEqual(candidate.issues[0],before.issues[0]);
 assert.equal(candidate.issues[1].activityId,gap.id);
 assert.equal(candidate.issues[1].code,'LEG_MISSING');
}
test('Madrid v3 retains both days, palace, market and return leg',()=>assertRemoval(after));
const changes=[
 ['protected time',p=>p.days[0].visits[2].start+=15],
 ['invented duration',p=>p.days[1].legs[0].durationMinutes=0],
 ['lost warning',p=>p.issues.pop()],
 ['lost day',p=>p.days.pop()],
 ['lost edge',p=>p.days[1].legs.shift()]
];
for(const [label,change] of changes){
 test('draft reader rejects '+label,()=>{
  const candidate=structuredClone(after);
  change(candidate);
  assert.throws(()=>validatePartialReferenceDraft(candidate,context));
 });
}
test('removal must also reject unrelated changes to a flexible visit',()=>{
 const altered=structuredClone(after);
 altered.days[1].visits[0].title='Otro mercado';
 assert.throws(()=>assertRemoval(altered));
});

// Compatibility probes for the current synthetic store, not a production
// edit implementation. Seed a hypothetical post-edit row directly in an
// isolated database to exercise existing readers and the initial save API.
import {DatabaseSync} from 'node:sqlite';
import {initializeGenerationJobMetadata,generationInputFingerprint} from '../../../../server/generation-job-store.mjs';
import {partialReferenceFixtureAccess} from '../../../../server/reference-partial-fixture-store.mjs';

const ownerId='owner_A',id=sample.draft.requestId,tripId=sample.draft.trip.id;
function savedFixture(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE owned_trips(id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(owner_id,id)); CREATE TABLE owned_attempts(owner_id TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('started','draft_ready','blocked','saved')),PRIMARY KEY(owner_id,id));");
 initializeGenerationJobMetadata(db);
 const open=(owner=ownerId)=>partialReferenceFixtureAccess(db,{
  ownerId:owner,clock:()=>Date.parse('2026-12-15T10:00:00Z'),readContext:()=>context
 });
 const access=open(),request='Madrid synthetic removal compatibility';
 assert.equal(access.claim(id,request).created,true);
 const draft=access.complete(id,{tripId,request,response:response(rawPlan())});
 assert.deepEqual(draft.trip.referencePlan,before);
 assert.equal(draft.trip.revision,1);
 const receipt=access.saveDraft(id,sample.save);
 assert.equal(receipt.trip.revision,2);
 assert.deepEqual(open().saveDraft(id,sample.save),receipt);
 return {db,open};
}
function seedEditedRow(db,refreshDigest){
 const row=db.prepare('SELECT body FROM owned_trips WHERE owner_id=? AND id=?').get(ownerId,tripId);
 const record=JSON.parse(row.body);
 assertRemoval(after);
 record.trip={...record.trip,referencePlan:after,revision:3};
 const body=JSON.stringify(record);
 assert.equal(db.prepare('UPDATE owned_trips SET body=?,revision=3 WHERE owner_id=? AND id=? AND revision=2')
  .run(body,ownerId,tripId).changes,1);
 if(refreshDigest){
  assert.equal(db.prepare("UPDATE owned_attempts SET partial_result_fingerprint=? WHERE owner_id=? AND id=? AND status='saved' AND result_trip_id=?")
   .run(generationInputFingerprint(body),ownerId,id,tripId).changes,1);
 }
}
test('a changed trip without its matching digest is rejected on all read paths',t=>{
 const {db,open}=savedFixture(t);
 seedEditedRow(db,false);
 const a=open();
 for(const read of [()=>a.readModel(tripId),()=>a.recover(id),()=>a.list(),()=>a.exportSnapshot()]){
  assert.throws(read,{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 }
});
test('a coherent v3 snapshot reopens on the same trip without a new generation',t=>{
 const {db,open}=savedFixture(t);
 seedEditedRow(db,true);
 const a=open(),trip=a.readModel(tripId);
 assert.equal(trip.revision,3);
 assert.equal(trip.id,tripId);
 assertRemoval(trip.referencePlan);
 assert.deepEqual(a.recover(id).trip.referencePlan,after);
 assert.deepEqual(a.exportSnapshot().trips,[trip]);
 const list=a.list();
 assert.equal(list.length,1);
 assert.equal(list[0].unverifiedLegCount,2);
 assert.equal(list[0].readiness,'draft');
 assert.equal(open('owner_B').readModel(tripId),null);
 assert.equal(open('owner_B').recover(id),null);
 assert.equal(db.prepare('SELECT count(*) n FROM owned_attempts').get().n,1);
});
// Characterization only. Replace these expectations with the approved
// receipt semantics before enabling edits. Acknowledging the latest version
// cannot establish the outcome of a particular decision.
test('current initial save replay follows latest revision, not the original receipt',t=>{
 const {db,open}=savedFixture(t);
 seedEditedRow(db,true);
 const a=open();
 assert.throws(()=>a.saveDraft(id,sample.save),{code:'REFERENCE_PARTIAL_SAVE_STALE'});
 const replay=a.saveDraft(id,{...sample.save,baseRevision:2});
 assert.equal(replay.trip.revision,3);
 assert.equal(a.readModel(tripId).revision,3);
});
test('an interrupted synthetic update rolls back both row and digest together',t=>{
 const {db,open}=savedFixture(t);
 const receipt=open().saveDraft(id,sample.save);
 db.exec('BEGIN IMMEDIATE');
 try{
  seedEditedRow(db,true);
  // Simulate failure to store the decision receipt before commit.
  db.exec('ROLLBACK');
 }catch(error){
  db.exec('ROLLBACK');
  throw error;
 }
 const a=open();
 assert.deepEqual(a.saveDraft(id,sample.save),receipt);
 assert.equal(a.readModel(tripId).revision,2);
 assert.deepEqual(a.readModel(tripId).referencePlan,before);
 assert.equal(a.list()[0].unverifiedLegCount,1);
});
