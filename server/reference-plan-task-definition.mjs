// Versioned internal task, not an HTTP contract or a live provider adapter.
// The raw model result has claims, never server verification or readiness.
// The existing coordinator must bind the definition identity before dispatch.
import {createHash} from 'node:crypto';
import {modelFirstGoal} from './research-model-first-definition.mjs';

const string={type:'string'},integer={type:'integer'};
const nullableString={type:['string','null']};
const nullableInteger={type:['integer','null']};
const enumeration=(...values)=>({type:'string',enum:values});
const list=items=>({type:'array',items});
const record=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const nullable=schema=>({anyOf:[schema,{type:'null'}]});

const citation=record({url:string,quote:string});
const fact=record({
 basis:enumeration('source_reported','model_estimate','traveler','unknown'),
 citations:list(citation)
});
const place=record({name:string,address:nullableString,identity:fact,location:fact});
const price=nullable(record({amount:{type:'number'},currency:string}));
const summary=nullable(record({text:string,fact}));
const visit=record({
 id:string,title:string,place,kind:enumeration('place','event','protected'),
 protectedActivityId:nullableString,start:integer,durationMinutes:integer,
 duration:fact,dateEvidence:fact,hours:fact,openingStart:nullableInteger,
 openingEnd:nullableInteger,summary,price,priceEvidence:fact,
 availability:enumeration('unknown','reported_available','reported_unavailable','not_required'),
 availabilityEvidence:fact,note:nullableString
});
const leg=record({
 id:string,fromId:string,toId:string,
 mode:enumeration('walk','car','transit','taxi','rail','flight','ferry','other'),
 departAt:string,arriveAt:string,durationMinutes:integer,duration:fact,note:nullableString
});
const option=record({
 id:string,title:string,place,intendedDate:string,proposedStart:nullableInteger,
 dateEvidence:fact,reason:string
});
const day=record({
 id:string,date:string,zone:string,city:string,start:integer,end:integer,
 startPlace:place,endPlace:place,visits:list(visit),legs:list(leg),
 preliminaryOptions:list(option),freeTimeNote:nullableString
});
const question=record({
 question:string,reason:enumeration('essential_date_missing','essential_destination_missing',
 'protected_constraint_conflict','essential_input_missing')
});
const resultSchema=record({
 schemaVersion:{type:'integer',enum:[1]},
 result:enumeration('plan','needs_input'),days:list(day),question:nullable(question)
});

const instructions=modelFirstGoal+' أنت المسؤول عن المهمة كاملة: افهم الطلب وسياق الرحلة، وابحث وحلل واختر التجارب ورتب الأيام والمبيت والانتقالات وراجع البرنامج بنفسك قبل إرجاعه. اختر استراتيجية البحث والأدوات المتاحة بنفسك ضمن الميزانية والصلاحيات. أرجع البرنامج النهائي بالترتيب المقصود، لا قائمة مرشحين يعاد ترتيبها. احم جميع المواعيد والحجوزات الواردة في سياق المسافر ولا تعدلها أو تنشئ حجزًا. اربط كل معلومة منشورة باستشهاد ومقتطف يدعم القيمة والهوية والتاريخ نفسه؛ الاستشهاد ليس إثباتًا أن رِحلة تحققت. لا تنسب للمسافر معلومة لم يذكرها. التقدير لا يصبح معلومة منشورة. اترك غير المعروف null حيث يسمح المخطط، ولا تختلق أسعارًا أو إتاحة. ضع الفعالية غير المثبتة بتاريخها في preliminaryOptions لا في الجدول. حدد الاسم والعنوان إن عُرف دون مطالبة المسافر باختيار مكان في الخرائط. أعد كل انتقال بوسيلته ومدته ووقته مع فرق التوقيت، وميز تقديرك عن المدة التي أرجعتها أداة. start وend للزيارة واليوم بالدقائق المحلية وفق zone، وتواريخ الانتقالات مع offset. لا تحذف زيارة مناسبة لمجرد نقص معلومة غير حاسمة، ولا تعرض خطة غير ممكنة كجاهزة. أعد needs_input فقط إن تعذر حل معلومة جوهرية من السياق، بسؤال واحد وdays فارغة. عند plan أعد question=null. لا تقرر حالة التحقق أو الجاهزية أو تنفذ أي إجراء خارجي.';

export function referencePlanTaskDefinition(){
 const version=1,task='plan_trip',strategy='reference_model';
 const format={type:'json_schema',name:'rihla_reference_plan_v1',strict:true,schema:structuredClone(resultSchema)};
 const fingerprint=createHash('sha256').update(JSON.stringify({task,strategy,version,instructions,format})).digest('hex');
 return {task,strategy,version,instructions,format,fingerprint};
}
