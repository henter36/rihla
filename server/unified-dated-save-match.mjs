// #598: comparison only, for the first save of an already validated preview.
// Owner IDs come from the authenticated scope and owner-scoped rows, never
// from the HTTP command. Does not grant permission, write, or regenerate.
import {isDeepStrictEqual} from 'node:util';

const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const snapshotKeys=['kind','status','requestId','draftId','tripId','revision','readiness','context','timing','journey','bookingExecuted'];
function validPreview(value){
 if(!value||!snapshotKeys.every(key=>Object.hasOwn(value,key))||Object.keys(value).length!==snapshotKeys.length)return false;
 const ids=[value.requestId,value.draftId,value.tripId];
 return value.kind==='dated_destination'&&value.status==='preview'&&value.readiness==='conditional'&&
  value.bookingExecuted===false&&value.journey?.estimatedTotalCost===null&&
  Number.isSafeInteger(value.revision)&&value.revision>=1&&
  ids.every(id=>uuid(id))&&new Set(ids.map(id=>id.toLowerCase())).size===ids.length;
}

// Capture before persistence so mutations of the original object cannot
// change the expected readback. Reject updates and extra client fields.
export function matchFirstDatedSave({ownerId,previewRow,command}={}){
 if(typeof ownerId!=='string'||!ownerId.trim()||previewRow==null||previewRow.ownerId!==ownerId)return null;
 const preview=previewRow.snapshot;
 if(!validPreview(preview))return null;
 const {requestId,draftId,revision}=preview;
 if(!isDeepStrictEqual(command,{requestId,draftId,resultRevision:revision,tripId:null,baseRevision:null}))return null;
 const expected=structuredClone(preview);
 expected.status='saved';
 return Object.freeze({
  tripId:expected.tripId,
  revision,
  matchesReadback(row){
   return row!=null&&row.ownerId===ownerId&&isDeepStrictEqual(row.snapshot,expected);
  }
 });
}
