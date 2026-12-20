import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {openOwnedStore} from '../../server/owned-store.mjs';
import {wholeReferenceLedgerAccess} from '../../server/reference-whole-journey-ledger.mjs';
import {referenceWholeInput} from '../../server/reference-whole-input.mjs';

// Each process rebuilds the trusted context from the synthetic contract example.
// Only the preview fingerprint crosses processes outside the database.
const [path,phase,fingerprint]=process.argv.slice(2);
const {input,draft}=JSON.parse(readFileSync(new URL('../../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const {requestId}=input,tripId=draft.trip.id;
const day=draft.journey.referencePlan.days[1],visit=day.visits[0];
const appointment={date:day.date,title:'موعد ثابت',place:visit.place.name,start:900,duration:60};
input.planning={zone:day.zone};
input.fixedAppointments=[appointment];
const context=()=>({input,ownedAppointments:referenceWholeInput(input).ownedAppointments});
const command={tripId,activityId:visit.id,baseRevision:2,proposedStart:720};
const clock=()=>Date.parse('2026-12-18T10:00:00Z');
const ownerId='owner_A';
if(phase==='seed')openOwnedStore(path,{ownerId,clock}).close();
const db=new DatabaseSync(path);
const access=(owner=ownerId)=>wholeReferenceLedgerAccess(db,{ownerId:owner,clock,readContext:context,referenceFixtures:true});
const ledger=access();

function seed(){
 assert.equal(ledger.claim(requestId).created,true);
 visit.durationMinutes=60;
 const fixed={...structuredClone(visit),id:'reserved',title:appointment.title,start:appointment.start,
  kind:'protected',protectedActivityId:context().ownedAppointments[0].id};
 day.visits.push(fixed);
 const outbound=day.legs[1];
 day.legs.splice(1,0,{...structuredClone(outbound),id:'connection',fromId:visit.id,toId:fixed.id,
  mode:'walk',durationMinutes:20,departAt:'2026-12-23T11:00:00+01:00',arriveAt:'2026-12-23T11:20:00+01:00'});
 outbound.fromId=fixed.id;
 const projected={status:'conditional_draft',journey:draft.journey,pending:[]};
 const result=ledger.complete(requestId,{tripId,projected});
 const approval={saveMode:'planning',baseRevision:1,acceptTentativeActivities:true};
 ledger.approve(requestId,{tripId,approval,expectedFingerprint:result.snapshotFingerprint});
 return ledger.get(tripId);
}

function preview(){
 const changes=()=>db.prepare('SELECT total_changes() AS n').get().n;
 const before=changes();
 const result=ledger.previewVisitEdit(command);
 assert.equal(changes(),before);
 assert.equal(result.impact.nextProtected,true);
 return result.previewFingerprint;
}

function rejectChanges(){
 assert.throws(()=>access('owner_B').approveVisitEdit(command,fingerprint),{code:'REFERENCE_EDIT_NOT_FOUND'});
 assert.throws(()=>ledger.approveVisitEdit(command,'invalid'),{code:'REFERENCE_EDIT_STALE'});
 appointment.start++;
 assert.throws(()=>ledger.approveVisitEdit(command,fingerprint),{code:'REFERENCE_APPROVAL_STALE'});
 return ledger.get(tripId);
}

function restore(){
 assert.throws(()=>ledger.approveVisitEdit(command,fingerprint),{code:'REFERENCE_EDIT_STALE'});
 assert.equal(ledger.claim(requestId).created,false);
 assert.deepEqual(ledger.recover(requestId),{status:'saved',requestId,tripId,revision:3});
 assert.equal(db.prepare('SELECT count(*) AS n FROM owned_attempts').get().n,1);
 assert.equal(db.prepare('SELECT count(*) AS n FROM owned_generation_drafts').get().n,0);
 assert.deepEqual(ledger.list(),[ledger.get(tripId)]);
 return ledger.get(tripId);
}

function commit(){
 return ledger.approveVisitEdit(command,fingerprint);
}
function interruptAfterCommit(){
 // Die before writing the receipt to stdout or closing SQLite cleanly.
 const receipt=commit();
 assert.equal(receipt.trip.revision,3);
 assert.equal(receipt.bookingExecuted,false);
 process.kill(process.pid,'SIGKILL');
}
const stages={seed,preview,rejectChanges,commit,interruptAfterCommit,restore};
try{
 const output=stages[phase]();
 process.stdout.write(JSON.stringify(output));
}finally{db.close()}
