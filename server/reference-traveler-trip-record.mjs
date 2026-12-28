// Native private owned-trip record: reference to write-ahead answer, not a
// duplicate model response and not a legacy itinerary. Only explicit edits.
import {fail,uuid} from './reference-general-rehearsal-record.mjs';
import {isOptionEditRecord} from './reference-traveler-option-edit.mjs';
import {isActivityEditRecord} from './reference-traveler-activity-edit.mjs';
const invalid=()=>fail('GENERAL_TRIP_RECORD_INVALID');
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const optionalText=v=>v===null||typeof v==='string';
export const isTravelerAnswerTrip=record=>record?.kind==='private_reference_trip'&&record.schemaVersion===6;
function validEdit(edit,index){
 if(isOptionEditRecord(edit,index)||isActivityEditRecord(edit,index))return true;
 return exact(edit,['baseRevision','activityId','proposedStart','previewFingerprint'])&&edit.baseRevision===index+2&&
  typeof edit.activityId==='string'&&Boolean(edit.activityId.trim())&&Number.isSafeInteger(edit.proposedStart)&&
  edit.proposedStart>=0&&edit.proposedStart<1440&&digest(edit.previewFingerprint);
}
export function readTravelerAnswerTripRecord(record){
 if(!isTravelerAnswerTrip(record)||!exact(record,['kind','schemaVersion','trip']))throw invalid();
 const t=record.trip;
 if(!exact(t,['id','revision','requestId','receiptId','requestFingerprint','archiveSha256','destination','startDate','endDate','readiness','bookingExecuted','edits'])||
  !uuid(t.id)||!uuid(t.requestId)||!uuid(t.receiptId)||t.id===t.requestId||!digest(t.requestFingerprint)||!digest(t.archiveSha256)||
  !optionalText(t.destination)||!optionalText(t.startDate)||!optionalText(t.endDate)||t.readiness!=='draft'||t.bookingExecuted!==false||
  !Array.isArray(t.edits)||t.revision!==2+t.edits.length||!t.edits.every((edit,index)=>validEdit(edit,index)))throw invalid();
 return structuredClone(record);
}
