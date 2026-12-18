// Internal raw model claims for the approved whole-journey design (#596).
// The server, not the model, will attach verification, source IDs, booking
// status, protected booking IDs and readiness during a later projection.
import {createHash} from 'node:crypto';
import {referencePlanTaskDefinition} from './reference-plan-task-definition.mjs';
import {partialReferenceTaskDefinition} from './reference-partial-task-definition.mjs';

const string={type:'string'},integer={type:'integer'};
const record=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const list=items=>({type:'array',items});
const nullable=schema=>({anyOf:[schema,{type:'null'}]});
const enumeration=(...values)=>({type:'string',enum:values});

function journeyClaims(day){
 const {startPlace:place}=day.properties;
 const {identity:fact}=place.properties;
 const mode=enumeration('walk','bike','car','transit','taxi','rail','flight','ferry','other');
 const cost=units=>nullable(record({amount:{type:'number'},currency:string,unit:enumeration(...units)}));
 const travelCost=cost(['person','party','vehicle','unknown']);
 const alternative=record({mode,durationMinutes:nullable(integer),duration:fact,cost:travelCost,costEvidence:fact,note:nullable(string)});
 const segment=record({id:string,role:enumeration('outbound','intercity','return'),fromStopId:string,toStopId:string,
  fromPlace:place,toPlace:place,mode,departAt:nullable(string),arriveAt:nullable(string),timing:fact,
  durationMinutes:nullable(integer),duration:fact,cost:travelCost,costEvidence:fact,alternatives:list(alternative),note:nullable(string)});
 const stop=record({id:string,city:string,country:nullable(string),zone:string,arrivalDate:string,departureDate:string});
 const lodgingOption=record({id:string,name:string,area:nullable(string),address:nullable(string),
  pricePerNight:cost(['room','person','party','unknown']),priceEvidence:fact,identity:fact,location:fact});
 const lodging=record({id:string,stopId:string,nights:list(string),chosenOptionId:nullable(string),options:list(lodgingOption)});
 return record({origin:record({city:string,country:nullable(string),zone:string}),stops:list(stop),
  travelSegments:list(segment),lodging:list(lodging),
  dayBindings:list(record({dayId:string,stopId:string,lodgingGroupId:nullable(string)}))});
}

export function referenceWholeTaskDefinition(){
 const previous=partialReferenceTaskDefinition(),{task,strategy}=previous,version=3;
 const format=structuredClone(previous.format);
 format.name='rihla_reference_whole_journey_v3';
 const properties=format.schema.properties;
 properties.schemaVersion.enum=[3];
 properties.journey=nullable(journeyClaims(properties.days.items));
 format.schema.required.push('journey');
 const instructions=referencePlanTaskDefinition().instructions+' الإصدار الثالث schemaVersion=3: المطلوب رحلة كاملة من مدينة انطلاق المسافر والعودة إليها، وليس برنامج أنشطة فقط. عند plan أعد journey والأيام، وعند needs_input أعد journey=null وdays فارغة. التزم بتاريخ البداية والنهاية والمسافرين وأبق المواعيد المحمية. إذا لم يحدد المسافر المبيت أو نقطة البداية والعودة اليومية أو الوسيلة فلا تطلبها كشرط؛ اخترها من سياق الرحلة واقترح بدائل مناسبة ضمن صلاحياتك. أنشئ محطات المدن بترتيبها واربط اليوم والمبيت بمعرفاتها، واحجز معرف origin للانطلاق والعودة فقط. اقترح انتقال الذهاب وبين المدن والعودة وخيارات وسيلة الانتقال وتكلفتها إن وجدت؛ لا تكرر الانتقال الرئيسي كتنقل يومي. احسب الأزمنة بإزاحاتها الزمنية المحلية، واترك المجهول null. اقتراح المبيت لكل مجموعة ليال متتالية وخيار مبدئي إن أمكن؛ لا تخترع مبيتًا لليلة انتقال ولا تجعل تقدير السعر عرضًا قابلًا للحجز. حافظ على فرق السعر حسب الوحدة وسعر الليلة ولا تخترع توفرًا أو حجزًا أو تأكيدًا. أعط الأدلة لكل ادعاء عبر المقتطفات، ولا تضع حالة تحقق أو مصدرًا موثوقًا أو معرف حجز من عندك. المجهول في الانتقالات اليومية يبقى null ولا تحذف اليوم أو الموعد المحمي، ولا تخفِ تعارضًا معروفًا بوضع null.';
 const fingerprint=createHash('sha256').update(JSON.stringify({task,strategy,version,instructions,format})).digest('hex');
 return {task,strategy,version,instructions,format,fingerprint};
}
