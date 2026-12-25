// The exact fingerprint still authorizes the exact wire body. A separate
// equality for duplicate lookup ignores only the server reference date and
// its known prompt extension; all traveler inputs, model, format and limits
// remain part of that identity. It never authorizes a new dispatch.
import {referenceGeneralTaskDefinition} from './reference-general-task-definition.mjs';
import {validDate} from './reference-general-travel-dates.mjs';
import {jsonHash} from './reference-general-rehearsal-record.mjs';

export const FLEXIBLE_FORMAT='rihla_reference_general_flexible_v4';
export function flexibleDuplicateKey(body){
 if(body?.text?.format?.name!==FLEXIBLE_FORMAT)return null;
 const current=referenceGeneralTaskDefinition({flexibleDates:true}),legacy=referenceGeneralTaskDefinition({flexibleDates:true,legacyFlexibleDateAnchor:true});
 if(body.instructions!==current.instructions&&body.instructions!==legacy.instructions)return null;
 const context=JSON.parse(body.input);
 if(body.instructions===current.instructions&&!validDate(context.requestReferenceDate))return null;
 delete context.requestReferenceDate;
 return jsonHash({...body,instructions:legacy.instructions,input:JSON.stringify(context)});
}
