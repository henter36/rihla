// Versioned internal model task for a flexible itinerary (#598).
// No provider dispatch, identity creation, booking action or source verification.
import {createHash} from 'node:crypto';
import {modelFirstGoal} from './research-model-first-definition.mjs';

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
export function flexiblePlanTaskDefinition(){
 const task='plan_flexible_trip',strategy='reference_model',version=1;
 const format={type:'json_schema',name:'rihla_flexible_plan_v1',strict:true,schema:structuredClone(schema)};
 const fingerprint=createHash('sha256').update(JSON.stringify({task,strategy,version,instructions,format})).digest('hex');
 return {task,strategy,version,instructions,format,fingerprint};
}
