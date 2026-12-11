// Short-lived diagnostic outcome in the existing reference fixture ledger.
// Preserve the projected plan and code/identifiers, not provider response text.
// This is not an approvable draft, correction, or retry authorization.
import {restoreConditionalReferencePlan} from './reference-draft-snapshot.mjs';
const fail=()=>Object.assign(new Error('REFERENCE_REVIEW_INVALID'),{code:'REFERENCE_REVIEW_INVALID'});
const codes=new Set(['REFERENCE_DATE_COVERAGE_INVALID','PROTECTED_CONFLICT','PROTECTED_MISSING',
 'VISIT_OUTSIDE_DAY','VISIT_ORDER_OR_OVERLAP','LEG_TIME_ARITHMETIC','LEG_DAY_REPRESENTATION_REVIEW',
 'LEG_WINDOW_CONFLICT','LEG_ADJACENCY_REVIEW','LEG_MISSING','DAY_TIME_REPRESENTATION_REVIEW',
 'DAY_ORDER_OR_ID_REVIEW','SUBJECT_ID_DUPLICATE','REFERENCE_REQUEST_ZONE_REVIEW','REFERENCE_REQUEST_WINDOW_CONFLICT']);
const label=value=>typeof value==='string'&&value.trim().length>0;
const optionalLabel=value=>value===null||label(value);
function diagnostic(value){
 if(value==null||!codes.has(value.code)||!optionalLabel(value.dayId??null)||!optionalLabel(value.subjectId??null)||
  Object.keys(value).some(key=>!['code','dayId','subjectId'].includes(key))){throw fail()}
 return {code:value.code,dayId:value.dayId??null,subjectId:value.subjectId??null};
}
export function referenceReviewBody({plan,diagnostics}={}){
 if(!Array.isArray(diagnostics)||diagnostics.length===0){throw fail()}
 return {kind:'reference_review_fixture',version:1,plan:restoreConditionalReferencePlan(plan),
  diagnostics:diagnostics.map(value=>diagnostic(value))};
}
export function readReferenceReviewBody(body){
 if(body?.kind!=='reference_review_fixture'||body.version!==1||Object.keys(body).length!==4){throw fail()}
 const {plan,diagnostics}=referenceReviewBody(body);
 return {status:'review_needed',plan,diagnostics};
}
