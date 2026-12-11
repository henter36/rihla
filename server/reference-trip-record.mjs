// Native saved-record candidate. Do not insert into owned_trips until its
// readers, exports and mutation services support the versioned record.
// The calling transaction must resolve the current owner, attempt, expiry,
// protected context and exact stored snapshot. No provider or booking action.
import {createHash} from 'node:crypto';
import {readNativeReferenceTripView,restoreNativeReferenceDraft} from './reference-native-snapshot.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const object=value=>value!=null&&typeof value==='object'&&!Array.isArray(value);
const fields=(value,keys)=>object(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const fingerprint=body=>createHash('sha256').update(body).digest('hex');

function planningApproval(approval){
 if(!fields(approval,['saveMode','baseRevision','acceptTentativeActivities'])||
  approval.saveMode!=='planning'||approval.acceptTentativeActivities!==true||
  !Number.isSafeInteger(approval.baseRevision)||approval.baseRevision<1||
  !Number.isSafeInteger(approval.baseRevision+1)){throw fail('REFERENCE_PLANNING_APPROVAL_REQUIRED')}
}
export function readReferenceTripRecord(record){
 if(!fields(record,['schemaVersion','kind','trip'])||record.schemaVersion!==2||record.kind!=='private_reference_trip'||
  !fields(record.trip,['id','revision','referencePlan'])){throw fail('REFERENCE_TRIP_RECORD_INVALID')}
 const {id,revision,referencePlan}=record.trip;
 const validated=readNativeReferenceTripView({tripId:id,revision,referencePlan});
 return {schemaVersion:2,kind:'private_reference_trip',trip:{...validated.trip,referencePlan:validated.referencePlan}};
}
// Only prepare the record from the body that was actually approved. A request
// cannot substitute a plan, manufacture source support, or carry reviewId.
export function prepareReferenceTripRecord({storedBody,expectedFingerprint,approval}={}){
 planningApproval(approval);
 if(typeof storedBody!=='string'||typeof expectedFingerprint!=='string'||fingerprint(storedBody)!==expectedFingerprint){
  throw fail('REFERENCE_APPROVAL_STALE');
 }
 let raw;
 try{raw=JSON.parse(storedBody)}catch{throw fail('REFERENCE_TRIP_RECORD_INVALID')}
 const snapshot=restoreNativeReferenceDraft(raw);
 if(snapshot.trip.revision!==approval.baseRevision){throw fail('REFERENCE_APPROVAL_STALE')}
 return readReferenceTripRecord({schemaVersion:2,kind:'private_reference_trip',
  trip:{id:snapshot.trip.id,revision:approval.baseRevision+1,referencePlan:snapshot.referencePlan}});
}
