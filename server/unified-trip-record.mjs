// Native unified record reader, not a writer or an HTTP contract.
// This envelope deliberately differs from private_flexible_fixture.
// Never persist it until authorization, privacy and mutation paths are ready.
import {readUnifiedSavedTripValue} from './unified-saved-fixture-reader.mjs';
const fail=()=>Object.assign(new Error('UNIFIED_SAVED_RECORD_INVALID'),{code:'UNIFIED_SAVED_RECORD_INVALID'});
export function isNativeUnifiedTrip(record){
 return record?.kind==='private_unified_trip';
}
export function readUnifiedTripRecord(record){
 if(record==null||typeof record!=='object'||Array.isArray(record)||
  Object.keys(record).length!==3||record.schemaVersion!==1||!isNativeUnifiedTrip(record)||
  !Object.hasOwn(record,'trip')){throw fail()}
 return {schemaVersion:1,kind:'private_unified_trip',trip:readUnifiedSavedTripValue(record.trip)};
}
