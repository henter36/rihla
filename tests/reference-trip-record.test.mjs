import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {referenceDraftSnapshot} from '../server/reference-draft-snapshot.mjs';
import {prepareReferenceTripRecord,readReferenceTripRecord} from '../server/reference-trip-record.mjs';
const tripId='22222222-2222-4222-8222-222222222222';
const fact={basis:'model_estimate',verification:'unchecked',sourceIds:[],checkedAt:null};
const place={name:'Fixture station',address:null,identity:fact,location:fact};
const endPlace={...place,name:'Second city hotel'};
const leg={id:'l1',fromId:'d1:start',toId:'d1:end',mode:'rail',departAt:'2027-01-02T09:00:00+01:00',
 arriveAt:'2027-01-02T11:00:00+01:00',durationMinutes:120,duration:fact,note:null};
const day={id:'d1',date:'2027-01-02',zone:'Europe/Madrid',city:'Fixture',start:540,end:720,
 startPlace:place,endPlace,visits:[],legs:[leg],preliminaryOptions:[],freeTimeNote:null};
const referencePlan={version:1,strategy:'reference_model',days:[day],sources:[],readiness:'conditional',issues:[]};
const snapshot=referenceDraftSnapshot({tripId,revision:1,referencePlan});
const storedBody=JSON.stringify(snapshot);
const digest=body=>createHash('sha256').update(body).digest('hex');
const approval={saveMode:'planning',baseRevision:1,acceptTentativeActivities:true};
const input={storedBody,expectedFingerprint:digest(storedBody),approval};

test('explicit planning approval prepares a versioned native trip without route review or coercion',()=>{
 const record=prepareReferenceTripRecord(input);
 assert.equal(record.trip.id,tripId);
 assert.equal(record.trip.revision,2);
 assert.deepEqual(record.trip.referencePlan,referencePlan);
 assert.equal(record.trip.referencePlan.days[0].legs[0].mode,'rail');
 assert.deepEqual(readReferenceTripRecord(JSON.parse(JSON.stringify(record))),record);
 assert.deepEqual(JSON.parse(storedBody),snapshot);
});
test('approval must explicitly accept a conditional plan, not a route approval or a substitute body',()=>{
 for(const changed of [{...approval,acceptTentativeActivities:false},{...approval,reviewId:'fake'},
  {...approval,referencePlan:{}},{saveMode:'planning',baseRevision:1}]){
  assert.throws(()=>prepareReferenceTripRecord({...input,approval:changed}),{code:'REFERENCE_PLANNING_APPROVAL_REQUIRED'});
 }
});
test('revision and full stored body fingerprint prevent approval of a different draft',()=>{
 assert.throws(()=>prepareReferenceTripRecord({...input,approval:{...approval,baseRevision:2}}),{code:'REFERENCE_APPROVAL_STALE'});
 const changed=JSON.stringify({...snapshot,referencePlan:{...referencePlan,days:[{...day,endPlace:place}]}});
 assert.throws(()=>prepareReferenceTripRecord({...input,storedBody:changed}),{code:'REFERENCE_APPROVAL_STALE'});
});
test('native record reader rejects fabricated source verification and unknown record fields',()=>{
 const saved=prepareReferenceTripRecord(input);
 assert.throws(()=>readReferenceTripRecord({...saved,rawProvider:'not allowed'}),{code:'REFERENCE_TRIP_RECORD_INVALID'});
 saved.trip.referencePlan.days[0].legs[0].duration.verification='supported';
 assert.throws(()=>readReferenceTripRecord(saved),{code:'REFERENCE_DRAFT_SNAPSHOT_INVALID'});
});
