// Structured administrative form schemas. All timestamps explicitly UTC.
const field=(name,label,type='text',extra={})=>({name,label,type,...extra});
const select=(name,label,options)=>field(name,label,'select',{options});
const opts=(...pairs)=>pairs.map(([value,label])=>({value,label}));
const identifier=(name,label)=>field(name,label,'text',{pattern:'(?:venue|session):[a-f0-9]{64}',max:72});
const utc=(name,label)=>field(name,label+' (UTC)','datetime-local');
const dossier=field('dossierRef','مرجع ملف الإثبات','text',{pattern:'dossier-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}',max:44});
const kinds=opts(['verified','تم التحقق'],['team_visited','تجربة الفريق'],['editorial_choice','اختيار رِحلة']);
const editorial=opts(['quality','الجودة'],['distinctiveness','التميز'],['family_experience','التجربة العائلية'],['accessibility','سهولة الوصول']);
const evidenceScopes={verified:opts(['identity','الهوية'],['location','الموقع'],['session_schedule','جدول الجلسة']),team_visited:opts(['completed_visit','زيارة مكتملة']),editorial_choice:editorial};
const evidenceBases={verified:opts(['official_source_checked','مراجعة المصدر الرسمي'],['organizer_confirmed','تأكيد المنظم']),team_visited:opts(['team_visit_documentation','توثيق زيارة الفريق']),editorial_choice:opts(['editorial_assessment','تقييم تحريري'])};
const badgeReasons={verified:opts(['source_checked','تمت مراجعة المصدر']),team_visited:opts(['documented_team_visit','زيارة فريق موثقة']),editorial_choice:editorial};
export const rejectionOptions=opts(['insufficient_evidence','أدلة غير كافية'],['duplicate','تكرار'],['identity_uncertain','هوية غير مؤكدة'],['other','سبب آخر']);
export function formFields(resource,variant){
 const common=[field('policyId','معرف سياسة المصدر','text',{max:100}),field('sourceKey','معرف السجل لدى المصدر','text',{max:100}),field('destination','الوجهة','text',{max:200}),field('name','الاسم','text',{max:240}),field('sourceUrl','رابط المصدر المرخص','url',{max:2000}),utc('checkedAt','تاريخ التحقق')];
 switch(resource){
 case 'drafts':return [...common,...(variant==='session'?[identifier('venueId','معرف المكان المعتمد'),field('date','تاريخ الجلسة','date'),field('zone','المنطقة الزمنية IANA','text',{max:100,placeholder:'Europe/Madrid'}),field('start','بداية الجلسة','time'),field('end','نهاية الجلسة','time')]:[field('city','المدينة','text',{max:120}),field('country','الدولة','text',{max:120}),field('aliases','أسماء بديلة (كل اسم في سطر)','textarea',{optional:true,max:2892})])];
 case 'identities':return [identifier('leftId','معرف السجل الأول'),identifier('rightId','معرف السجل الثاني'),select('basis','أساس المطابقة',opts(['official_cross_reference','إحالة رسمية'],['organizer_confirmation','تأكيد المنظم'],['verified_branch_identity','هوية الفرع المتحققة']))];
 case 'exclusions':return [identifier('itemId','معرف السجل'),select('reason','سبب الاستبعاد',opts(['temporary_closure','إغلاق مؤقت'],['permanent_closure_reported','إغلاق دائم مبلغ عنه'],['safety_review','مراجعة السلامة'],['misleading_information','معلومات مضللة'],['documented_quality_issue','مشكلة جودة موثقة'],['identity_uncertain','هوية غير مؤكدة'])),utc('until','نهاية الاستبعاد')];
 case 'evidence':return [identifier('itemId','معرف السجل'),field('scope','نطاق الدليل','checkboxes',{options:evidenceScopes[variant]}),utc('occurredAt','وقت الدليل'),select('basis','أساس الإثبات',evidenceBases[variant]),dossier];
 case 'badges':return [identifier('itemId','معرف السجل'),field('evidenceRef','معرف الدليل المعتمد','text',{max:100}),select('reason','سبب الشارة',badgeReasons[variant])];
 case 'images':return [identifier('itemId','معرف السجل'),field('grantId','معرف منحة الصورة','text',{max:100}),field('url','رابط الصورة المرخص','url',{max:2000}),field('sourceUrl','رابط مصدر الصورة','url',{max:2000}),field('attribution','النسب لصاحب الحقوق','text',{max:240}),dossier,field('quality','تقييم الجودة (1–5)','number',{min:1,maxValue:5,defaultValue:'3'}),utc('expiresAt','انتهاء صلاحية الصورة')];
 default:throw Error('نوع الطلب غير صالح');
 }
}
export function variants(resource){return resource==='drafts'?opts(['venue','مكان'],['session','جلسة']):['evidence','badges'].includes(resource)?kinds:null}
function invalid(){throw Error('راجع الحقول الإلزامية وصيغة البيانات')}
export function formPayload(resource,variant,values){
 const choices=variants(resource);if(choices&&!choices.some(x=>x.value===variant))invalid();
 const out={};
 for(const f of formFields(resource,variant)){
  const raw=values[f.name];
  if(f.type==='checkboxes'){
   if(!Array.isArray(raw)||!raw.length||new Set(raw).size!==raw.length||raw.some(x=>!f.options.some(o=>o.value===x)))invalid();
   out[f.name]=raw;continue;
  }
  if(typeof raw!=='string')invalid();const v=raw.trim();
  if(!v&&!f.optional||f.max&&v.length>f.max||f.pattern&&!(new RegExp('^(?:'+f.pattern+')$')).test(v))invalid();
  if(f.type==='select'&&!f.options.some(o=>o.value===v))invalid();
  if(f.type==='datetime-local'){
   if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v))invalid();
   const d=new Date(v+':00Z');if(!Number.isFinite(d.valueOf())||d.toISOString().slice(0,16)!==v)invalid();out[f.name]=v+':00Z';
  }else if(f.type==='number'){const n=Number(v);if(!Number.isInteger(n)||n<f.min||n>f.maxValue)invalid();out[f.name]=n}
  else if(f.name==='aliases'){const a=[...new Set(v.split('\n').map(x=>x.trim()).filter(Boolean))];if(a.length>12||a.some(x=>x.length>240))invalid();out[f.name]=a}
  else if(f.type==='url'){let u;try{u=new URL(v)}catch{invalid()}if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash)invalid();out[f.name]=v}
  else out[f.name]=v;
 }
 if(resource==='drafts'){if(variant==='session'&&out.end<=out.start)invalid();return {version:1,venues:variant==='venue'?[out]:[],sessions:variant==='session'?[out]:[]}}
 if(resource==='evidence'||resource==='badges')out.kind=variant;
 return out;
}
