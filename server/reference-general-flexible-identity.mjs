// The exact fingerprint still authorizes the exact wire body. A separate
// recovery key ignores only known prompt revisions and (for the flexible
// task) the server reference date. All traveler inputs, model, format and
// limits remain in that key. It never authorizes a new dispatch.
import {referenceGeneralTaskDefinition} from './reference-general-task-definition.mjs';
import {validDate} from './reference-general-travel-dates.mjs';
import {jsonHash} from './reference-general-rehearsal-record.mjs';
import {isTravelerAnswerSnapshot,validTravelerAnswerSnapshot} from './reference-traveler-answer-snapshot.mjs';

const FLEXIBLE_FORMAT='rihla_reference_general_flexible_v4';
const DATED_FORMAT='rihla_reference_general_journey_v4';
function family(flexibleDates){
 const current=referenceGeneralTaskDefinition({flexibleDates});
 const prior=referenceGeneralTaskDefinition({flexibleDates,legacyTravelOptions:true});
 if(flexibleDates){
  const legacy=referenceGeneralTaskDefinition({flexibleDates:true,legacyFlexibleDateAnchor:true});
  return {known:[current,prior,legacy],baseline:legacy,unanchored:legacy};
 }
 const legacy=referenceGeneralTaskDefinition({legacyInstructions:true});
 return {known:[current,prior,referenceGeneralTaskDefinition({legacyTopologyInstructions:true}),legacy],baseline:legacy,unanchored:null};
}
export function generalDuplicateKey(body){
 const format=body?.text?.format?.name;
 if(format!==FLEXIBLE_FORMAT&&format!==DATED_FORMAT)return null;
 const flexible=format===FLEXIBLE_FORMAT,{known,baseline,unanchored}=family(flexible);
 const definition=known.find(item=>item.instructions===body.instructions);
 if(!definition)return null;
 let input=body.input;
 if(flexible){
  const context=JSON.parse(input);
  if(definition!==unanchored&&!validDate(context.requestReferenceDate))return null;
  delete context.requestReferenceDate;
  input=JSON.stringify(context);
 }
 return jsonHash({...body,instructions:baseline.instructions,input});
}


// Exact request authorization remains distinct; only a verified derivation
// from the private original V4 body may share its recovery family.
export function generalSnapshotDuplicateKey(snapshot){
 if(!isTravelerAnswerSnapshot(snapshot))return generalDuplicateKey(snapshot.requestBody);
 return validTravelerAnswerSnapshot(snapshot)?generalDuplicateKey(snapshot.legacyRequestBody):null;
}
