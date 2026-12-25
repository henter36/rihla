// #603/#598: private general rehearsal raw claims. This does not modify V3
// or implement a production endpoint. Origin and return are independent;
// a missing boundary must never be manufactured to satisfy a schema.
import {createHash} from 'node:crypto';
import {referenceWholeTaskDefinition} from './reference-whole-task-definition.mjs';
import {referencePlanTaskDefinition} from './reference-plan-task-definition.mjs';

const record=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const nullable=schema=>({anyOf:[schema,{type:'null'}]});
const text={type:'string'};
const list=items=>({type:'array',items});
export function referenceGeneralTaskDefinition({legacyInstructions=false,legacyTopologyInstructions=false,flexibleDates=false,legacyFlexibleDateAnchor=false,legacyTravelOptions=false}={}){
 const previous=referenceWholeTaskDefinition(),{task,strategy}=previous,version=4;
 const format=structuredClone(previous.format),root=format.schema.properties;
 format.name='rihla_reference_general_journey_v4';
 root.schemaVersion.enum=[version];
 const journey=root.journey.anyOf[0].properties;
 const endpoint=record({city:text,country:nullable(text),zone:nullable(text)});
 const segment=journey.travelSegments.items;
 segment.properties.mode=nullable(segment.properties.mode);
 segment.properties.fromPlace=nullable(segment.properties.fromPlace);
 segment.properties.toPlace=nullable(segment.properties.toPlace);
 const boundary=record({stopId:text,place:nullable(root.days.items.properties.startPlace),segment:nullable(segment)});
 root.journey=nullable(record({origin:nullable(endpoint),returnCity:nullable(endpoint),stops:journey.stops,
  outbound:boundary,return:boundary,intercity:list(segment),lodging:journey.lodging,
  dayBindings:journey.dayBindings,pendingTravelDates:list(text),estimatedTotalCost:{type:'null'}}));
 const originalInstructions=referencePlanTaskDefinition().instructions+
  ' الإصدار الرابع فقط schemaVersion=4. المطلوب رحلة مؤرخة كاملة وفق سياق المسافر. مدينة الانطلاق والعودة مستقلتان؛ إذا كانت مدينة الانطلاق غير معلومة أعد journey.origin=null وoutbound.segment=null، وإذا كانت العودة غير معلومة ولم يحدد المسافر العودة إلى الانطلاق صراحة فأعد returnCity=null وreturn.segment=null. لا تجعل أيًا منهما شرطًا لإعداد البرنامج المحلي. أعد المدن بالترتيب والانتقالات بينها، وأبق اسم المكان ووسيلة الانتقال ووقته ومدته وسعره غير المعلوم null. اربط outbound وreturn بأول وآخر محطة، واستخدم معرف origin أو return_city للطرف الخارجي المعلوم فقط. المبيت خيارات مقترحة؛ لا تختلق ليلة أو حجزًا. التواريخ المحلية مع المنطقة الزمنية والإزاحة لكل طرف؛ احسب ترتيب الانتقالات بالزمن المطلق لا بترتيب التاريخ المكتوب، وراع عبور الليل وخط التاريخ الدولي، وميز أيام السفر المحسومة أو غير المحسومة عن أيام الزيارات، ضمن pendingTravelDates للتواريخ دون برنامج محلي. لا تضف يومًا أو ليلة أو تحذف موعدًا محميًا لإكمال التقويم. حافظ على نوافذ الوصول والمغادرة التي أعطاها المسافر وتاريخ العودة المحلي إن عُرف. اترك estimatedTotalCost=null في هذا العقد الاختباري، واذكر الأدلة على أي تقدير جزئي. لا تدعِ توفرًا أو تأكيدًا أو سعرًا قابلًا للحجز؛ لا تستبدل رغبات المسافر ولا تعيد تصنيفها كحقائق. عند needs_input أعد journey=null وdays فارغة؛ لا تطلب أصلًا أو مبيتًا لمجرد غيابهما.';
 // Retain the exact previous prompt for already-pinned rehearsal snapshots.
 const previousInstructions=originalInstructions+
  ' في رحلة يومية A→B→A صرّح بمقطعي الذهاب والرجوع داخل intercity واربط return بالمدينة الأساسية؛ لا تكرر المقطع الرئيسي كتنقل يومي. استخدم <day-id>:start و<day-id>:end ومعرف الزيارة الحقيقي، ومعرف خيار المبيت المختار للمرور به، ومعرف <segment-id>:from/to لأطراف مقطع الرحلة اليومية؛ لا تكرر الانتقال الرئيسي في legs. اقترح المبيت ونقاط البداية والنهاية اليومية عند غيابها دون فرض حجز؛ nights ليالٍ محلية متتالية فقط، ومبيت اليوم الأخير عند الخروج منه يحيل إلى مجموعة الليلة السابقة ولا يضيف ليلة. حافظ على السعر لكل وحدة وسعر الليلة، ولا تخفِ تعارضًا معلومًا باستخدام null.';
 const topologyInstructions=previousInstructions+
  ' في برنامج متعدد قواعد الإقامة رتب stops حسب أول زيارة، وكل رحلة يومية داخل أي قاعدة إقامة تستعمل مقطعي intercity صريحين A→B→A دون تكرار محطة القاعدة في stops. اربط dayBindings بيوم مدينة الزيارة ومجموعة مبيت القاعدة الصحيحة. اربط return بآخر قاعدة مغادرة فعلية، لا بمحطة رحلة يومية انتهت بالعودة. احتفظ بمصادر البحث والخيارات والمجهولات داخل حقول العقد ولا تحول ادعاءً غير مؤكد إلى حجز.';
 let instructions=topologyInstructions;
 if(legacyTopologyInstructions)instructions=previousInstructions;
 if(legacyInstructions)instructions=originalInstructions;
 if(flexibleDates){
  format.name='rihla_reference_general_flexible_v4';
  root.dateProposal=nullable(record({startDate:text,endDate:text,durationDays:{type:'integer'},reason:text}));
  format.schema.required.push('dateProposal');
  instructions+=' يوجد تاريخ بدء أو نهاية غير محدد في المدخل. لا تطلب التاريخ لمجرد غيابه؛ اقترح فترة مستقبلية مناسبة وفق البحث وسياق المسافر، وقدم برنامجها في الرد نفسه. dateProposal يحدد تاريخ البدء والنهاية المحليين المقترحين، وعدد الأيام شاملًا التاريخين (durationDays)، وسبب الاختيار (reason). لا تغير تاريخًا أو مدة أو موعدًا أو نافذة سفر أعطاها المسافر، ولا تدّعِ أن تاريخًا مقترحًا صادر من المسافر. اجعل مدة الاقتراح في حدود 14 يومًا. استخدم days وstops وnights المتفقة مع الفترة المقترحة، وأبق المسافرين المجهولين غير محددين. إذا تعذر حل معلومة جوهرية أخرى حقًا، أعد needs_input وdateProposal=null. لا حجز أو تأكيد تلقائي.';
  if(!legacyFlexibleDateAnchor)instructions+=' requestReferenceDate هو تاريخ UTC المرجعي المثبت عند إنشاء الطلب من الخادم، وليس تاريخ السفر أو منطقة المسافر. لا تقترح بداية قبل هذا المرجع؛ إذا كان قيد المسافر يمنع اختيار فترة مستقبلية مناسبة فلا تغيّر القيد ولا تختلق تاريخًا، واستخدم needs_input عند الحاجة.';
 }

 // A new prompt extension, not a new response schema. The old variants
 // remain byte-identical for reading and recovering already-issued receipts.
 if(!legacyInstructions&&!legacyTopologyInstructions&&!legacyFlexibleDateAnchor&&!legacyTravelOptions){
  instructions+=' عند ملاءمة الطيران ومعرفة طرفي المقطع، ابحث عن خيارات الذهاب والعودة أو الانتقال بين المدن للفترة المحددة أو المقترحة. ضع الخيار الرئيس المناسب في المقطع، والبدائل المفيدة في alternatives، ومنها بديل آخر بالطيران نفسه إذا وجد؛ لا تكتف بذكر الوسيلة إذا وجدت تفاصيل مفيدة. استخدم حقول الوقت والمدة والتكلفة ووحدتها والدليل كما يدعمها العقد. ميّز خيارات الطيران في note بما ثبت من شركة أو رقم رحلة أو مطار أو توقيت، مع رابط المصدر إن لم يوجد حقل دليل مناسب للتفصيل؛ لا تختلقه ولا تنسب له تحققًا أو توفرًا. إذا غاب طرف المقطع لا تفترضه لتوليد رحلة طيران. عندما يلزم مبيت فعلي اقترح خيارات إقامة مناسبة في lodging.options لكل مجموعة ليال، مع الاسم والعنوان والمنطقة وسعر الليلة ووحدته وأدلة الهوية والسعر إن توفرت؛ لا تكرر الخيار نفسه لإكمال عدد، ولا تضف ليالي السفر أو حجزًا. chosenOptionId اقتراح متسق مع البرنامج أو null إن لم يتحدد. اترك السعر والوقت والمدة والعنوان وغير ذلك من الحقول القابلة للعدم null عند غياب المعلومات، واجعل دليل الحقل غير المعلوم unknown بلا استشهاد مختلق. عند عدم العثور على بدائل مناسبة لا تخترعها، وأوضح في note أو freeTimeNote ما تعذر تحديده بحسب الموضع؛ أبق البرنامج والخيارات المتاحة ولا تجعل نقص السعر أو المبيت أو الطيران غير المناسب شرطًا لإعداد الرحلة. الأسعار تقديرات أو معلومات مرصودة وليست عروض حجز حية.';
 }

 const fingerprint=createHash('sha256').update(JSON.stringify({task,strategy,version,instructions,format})).digest('hex');
 return {task,strategy,version,instructions,format,fingerprint};
}
