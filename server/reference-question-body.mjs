// Strict short-lived question body. Never a trip, provider receipt or retry token.
const reasons=new Set(['essential_date_missing','essential_destination_missing','protected_constraint_conflict','essential_input_missing']);
const fail=()=>Object.assign(new Error('REFERENCE_QUESTION_INVALID'),{code:'REFERENCE_QUESTION_INVALID'});
function exact(value,keys){
 return value!=null&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
}
function valid(value){
 return exact(value,['question','reason'])&&typeof value.question==='string'&&
  value.question.trim().length>0&&reasons.has(value.reason);
}
export function referenceQuestionBody(value){
 if(!valid(value)){throw fail()}
 return {kind:'reference_question_fixture',version:1,question:value.question,reason:value.reason};
}
export function readReferenceQuestionBody(body){
 if(!exact(body,['kind','version','question','reason'])||body.kind!=='reference_question_fixture'||body.version!==1||
  !valid({question:body.question,reason:body.reason})){throw fail()}
 return {status:'needs_input',question:body.question,reason:body.reason};
}
