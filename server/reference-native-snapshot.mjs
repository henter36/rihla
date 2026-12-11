// Native fixture storage adapter. Keep the v3 unchecked validator unchanged;
// v4 is produced only from an independently observed, schema-checked result.
// Callers must establish trusted evidence provenance before invoking prepare.
import {referenceDraftSnapshot,restoreReferenceDraftSnapshot,isReferenceDraftSnapshot} from './reference-draft-snapshot.mjs';
import {prepareObservedReferenceSnapshot,restoreObservedReferenceSnapshot} from './reference-observed-snapshot.mjs';
const fail=()=>Object.assign(new Error('REFERENCE_NATIVE_SNAPSHOT_INVALID'),{code:'REFERENCE_NATIVE_SNAPSHOT_INVALID'});
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const exact=(value,keys)=>value!=null&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
function checkedTrip(trip){
 if(!exact(trip,['id','revision'])||!uuid(trip.id)||!Number.isSafeInteger(trip.revision)||trip.revision<1){throw fail()}
 return {...trip};
}
export function isNativeReferenceDraft(raw){
 return isReferenceDraftSnapshot(raw)||raw?.version===4;
}
function observedPlan(referencePlan){
 return restoreObservedReferenceSnapshot({version:1,kind:'reference_observed_candidate',referencePlan}).referencePlan;
}
export function restoreNativeReferenceDraft(raw){
 if(raw?.version!==4){return restoreReferenceDraftSnapshot(raw)}
 if(!exact(raw,['version','kind','trip','referencePlan'])||raw.kind!=='reference_observed_fixture'){throw fail()}
 return {version:4,kind:raw.kind,trip:checkedTrip(raw.trip),referencePlan:observedPlan(raw.referencePlan)};
}
export function prepareObservedNativeDraft({tripId,revision,result,evidence}={}){
 const snapshot=prepareObservedReferenceSnapshot(result,evidence);
 return restoreNativeReferenceDraft({version:4,kind:'reference_observed_fixture',
  trip:{id:tripId,revision},referencePlan:snapshot.referencePlan});
}
// For internal read projections only: not a write or evidence admission path.
export function readNativeReferenceTripView({tripId,revision,referencePlan}={}){
 if(Array.isArray(referencePlan?.sources)&&referencePlan.sources.length){
  return {trip:checkedTrip({id:tripId,revision}),referencePlan:observedPlan(referencePlan)};
 }
 const snapshot=referenceDraftSnapshot({tripId,revision,referencePlan});
 return {trip:snapshot.trip,referencePlan:snapshot.referencePlan};
}
