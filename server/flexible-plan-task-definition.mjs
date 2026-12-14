// Versioned internal model task for a flexible itinerary (#598).
// No provider dispatch, identity creation, booking action or source verification.
import {createHash} from 'node:crypto';
import {modelFirstGoal} from './research-model-first-definition.mjs';
import {referencePlanTaskDefinition} from './reference-plan-task-definition.mjs';

const string={type:'string'},number={type:'number'},integer={type:'integer'};
const record=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const list=items=>({type:'array',items});
const nullable=schema=>({anyOf:[schema,{type:'null'}]});
const citation=record({url:string,quote:string});
const stop=record({id:string,city:string,suggestedNights:nullable(integer),reason:string});
const experience=record({title:string,stopId:string,reason:string,citations:list(citation)});
const estimatedCost=record({min:number,max:number,currency:string,unit:{type:'string',enum:['person','party']},basis:string});
const plan=record({suggestedDurationDays:nullable(integer),stops:list(stop),experiences:list(experience),
 suggestedPeriod:nullable(string),estimatedCost:nullable(estimatedCost),unknownCosts:list(string),constraints:list(string)});
const schema=record({schemaVersion:{type:'integer',enum:[1]},result:{type:'string',enum:['flexible','needs_input']},
 plan:nullable(plan),uncertainties:list(string),question:nullable(record({field:string,question:string,reason:string}))});
const instructions=modelFirstGoal+' هذه مهمة إعداد خطة مرنة غير مؤرخة. الوجهة وحدها تكفي للبدء، ولا تطلب تاريخًا أو مبيتًا أو وسيلة نقل أو عدد مسافرين لمجرد غيابه. احترم التاريخ الواحد إن وُجد، وميّز نافذة الإجازة عن تاريخ السفر، ولا تختلق الطرف الآخر. افهم السياق والقيود والمواعيد المحمية وابحث واختر ترتيب المدن والليالي والتجارب والمدة المناسبة وأفضل فترة بنفسك. لا تنسب افتراضًا إلى المسافر. اذكر المجهول والقيود، ولا تختلق جدولًا يوميًا مؤرخًا أو إتاحة أو أسعارًا مؤكدة أو فعالية بتاريخ. التكلفة نطاق تقديري مع أساسه وعملته ووحدته إن أمكن، وإلا null؛ اذكر التكاليف التي لم تُحسب. استشهد بمقتطف ورابط لكل معلومة منشورة حاسمة في التجارب، ولا تعتبر الاستشهاد تحققًا مستقلًا. لا تنشئ معرف رحلة أو تفويضًا أو حالة جاهزية أو حجزًا. أعد flexible مع plan وquestion=null، أو needs_input مع plan=null وسؤال جوهري واحد فقط عند تعذر التقدم من السياق. لا تفرض استراتيجية بحث أو ترتيب أدوات على النموذج.';
const suggestedDates=record({startDate:string,endDate:string,reason:string});
const dailyProgram=record({days:referencePlanTaskDefinition().format.schema.properties.days});
const v2Schema=record({...schema.properties,schemaVersion:{type:'integer',enum:[2]},
 plan:nullable(record({...plan.properties,suggestedDates,suggestedProgram:nullable(dailyProgram)}))});
const v2Instructions=modelFirstGoal+' أنت تعد خطة مرنة مع تواريخ مقترحة من النموذج لا تواريخ سفر مؤكدة. الوجهة وحدها تكفي للبدء. اختر نطاقًا واقعيًا داخل نافذة الإجازة وحافظ على أي تاريخ صريح. لا تفترض مدينة انطلاق أو عدد مسافرين أو حجوزات مجهولة. أرجع سبب اختيار التاريخين وبرنامج الأيام عليهما إذا أمكن؛ لا تنشئ حقائق أو أسعارًا أو إتاحة. إذا تعذر إعداد البرنامج أرجع suggestedProgram=null واذكر السبب. لهذه الشريحة برنامج يومي فقط، لا تدّع اكتمال رحلة الوصول والعودة. اختر استراتيجية البحث بنفسك، واحترم المواعيد والحجوزات. لا تدّع حماية حجز بلا دليل مستقل. رتب الأيام والزيارات والانتقالات بنفسك. لكل يوم اكتب معرّفات انتقالات بين اليوم:start والزيارات واليوم:end، والأزمنة المحلية مع المنطقة والتواريخ ذات فرق التوقيت. افصل الاستشهاد بالمقتطف والرابط عن التقدير. لا تقرر التحقق أو الجاهزية. التكلفة نطاق تقديري للمجموعة المعروفة فقط (party) وإلا null، واذكر المجهول. أرجع schemaVersion=2 وflexible مع plan وquestion=null، أو needs_input مع plan=null وسؤال جوهري واحد فقط عند تعذر التقدم.';
export function flexiblePlanTaskDefinition(version=1){
 if(version!==1&&version!==2){throw new Error('FLEXIBLE_TASK_VERSION_UNSUPPORTED')}
 const task='plan_flexible_trip',strategy='reference_model';
 const selectedInstructions=version===1?instructions:v2Instructions;
 const format={type:'json_schema',name:'rihla_flexible_plan_v'+version,strict:true,schema:structuredClone(version===1?schema:v2Schema)};
 const fingerprint=createHash('sha256').update(JSON.stringify({task,strategy,version,instructions:selectedInstructions,format})).digest('hex');
 return {task,strategy,version,instructions:selectedInstructions,format,fingerprint};
}
