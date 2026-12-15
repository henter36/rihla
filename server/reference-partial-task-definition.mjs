// Separate model-task version for the approved v3 partial presentation.
// The existing v1 definition and all provider selection remain unchanged.
import {createHash} from 'node:crypto';
import {referencePlanTaskDefinition} from './reference-plan-task-definition.mjs';
export function partialReferenceTaskDefinition(){
 const previous=referencePlanTaskDefinition(),{task,strategy}=previous,version=2;
 const format=structuredClone(previous.format);
 format.name='rihla_reference_partial_plan_v2';
 const schema=format.schema,fields=schema.properties.days.items.properties.legs.items.properties;
 schema.properties.schemaVersion.enum=[2];
 fields.mode={anyOf:[fields.mode,{type:'null'}]};
 for(const key of ['departAt','arriveAt','durationMinutes']){
  fields[key]={type:[fields[key].type,'null']};
 }
 const instructions=previous.instructions+' في الإصدار الثاني فقط: إذا لم تعرف وسيلة الانتقال أو توقيته أو مدته، أعد الحقل المطلوب بقيمة null، وأبق بقية الحقول المعروفة والمرساتين. لا تختلق قيمة ولا تحذف اليوم أو الموعد المحمي، ولا تخفِ تعارضًا معروفًا بوضع null. schemaVersion=2. هذه ادعاءات فقط وليست جاهزية أو إذن تنفيذ.';
 const fingerprint=createHash('sha256').update(JSON.stringify({task,strategy,version,instructions,format})).digest('hex');
 return {task,strategy,version,instructions,format,fingerprint};
}
export function incompleteReferenceLeg(leg){
 return leg.mode===null||leg.departAt===null||leg.arriveAt===null||leg.durationMinutes===null;
}
