import {formFields,variants,formPayload,rejectionOptions} from './library-forms.mjs';
// Same-origin local console. All data rendered as text, credentials in memory.
const $=id=>document.getElementById(id);
const el=(tag,value)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=String(value);return n};
const groups={catalog:'المكتبة',quality:'الجودة',recommendations:'الترشيحات',priorities:'أولويات التطوير',drafts:'المسودات',identities:'المطابقة',exclusions:'الاستبعاد',evidence:'الأدلة',badges:'الشارات',images:'الصور',audit:'التدقيق'};
const allowed={catalog:['library_editor','library_approver','evidence_editor','evidence_approver','image_editor','image_approver'],quality:['library_editor','library_approver'],recommendations:['library_editor','library_approver'],priorities:['library_editor','library_approver'],drafts:['library_editor','library_approver'],identities:['library_editor','library_approver'],exclusions:['library_editor','library_approver'],evidence:['evidence_editor','evidence_approver'],badges:['library_editor','library_approver'],images:['image_editor','image_approver'],audit:['library_audit']};
const editors={drafts:'library_editor',identities:'library_editor',exclusions:'library_editor',evidence:'evidence_editor',badges:'library_editor',images:'image_editor'};
const approvers={drafts:'library_approver',identities:'library_approver',exclusions:'library_approver',evidence:'evidence_approver',badges:'library_approver',images:'image_approver'};
const fields={id:'المعرف',itemId:'معرف السجل',name:'الاسم',kind:'النوع',destination:'الوجهة',canonicalId:'الهوية الموحدة',sourceUrl:'المصدر',policyId:'سياسة المصدر',checkedAt:'آخر تحقق',expiresAt:'انتهاء الصلاحية',excluded:'مستبعد',verified:'تم التحقق',city:'المدينة',country:'الدولة',aliases:'أسماء بديلة',venueId:'المكان',date:'التاريخ',zone:'المنطقة الزمنية',start:'البداية',end:'النهاية',status:'الحالة',editorId:'مقدم الطلب',reason:'السبب',basis:'أساس المراجعة',dossierRef:'مرجع الملف',deliveries:'مرات التسليم',lastDay:'آخر يوم',observation:'الملاحظة',scope:'النطاق',quality:'الجودة',attribution:'النسب',licenseLabel:'الترخيص',rights:'الحقوق',url:'رابط الصورة',action:'الإجراء',actor:'الموظف',at:'التوقيت',code:'المؤشر',severity:'الأولوية',candidateIds:'معرفات محتملة'};
let token='',principal=null,epoch=0,section='',offset=0,nextOffset=null,busy=false;
const role=r=>principal?.roles.includes(r)===true;
const note=(s,error=false)=>{$('notice').textContent=s;$('notice').classList.toggle('warn',error)};
function disconnect(message='تم قطع الاتصال'){
 epoch++;token='';principal=null;busy=false;section='';offset=0;nextOffset=null;$('token').value='';$('identity').textContent='';$('content').replaceChildren();$('tabs').replaceChildren();$('workspace').hidden=true;$('logout').hidden=true;note(message);
}
async function request(path,data,session=epoch){
 if(!/^\/library\/[a-z]+(?:\/[a-f0-9-]{36}\/(?:decision|revoke))?$/.test(path)||!token)throw Error('طلب غير صالح');
 const response=await fetch(path,{method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)}),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
 if(session!==epoch)throw Error('SESSION_CHANGED');
 if(response.status===401){disconnect('انتهت الجلسة');throw Error('SESSION_CHANGED')}
 const result=await response.json();
 if(session!==epoch)throw Error('SESSION_CHANGED');
 if(response.status===403||response.status===404){disconnect('انتهت صلاحية الوصول؛ أعد الاتصال للتحقق من الأدوار');throw Error('SESSION_CHANGED')}
 if(!response.ok)throw Error(result.error??'REQUEST_FAILED');
 return result;
}
async function run(fn){
 if(busy)return;busy=true;const s=epoch;
 try{await fn(s)}catch(e){if(s===epoch&&e.message!=='SESSION_CHANGED')note('تعذر الإجراء: '+e.message,true)}finally{if(s===epoch)busy=false}
}
const button=(label,fn,secondary=false)=>{const b=el('button',label);b.type='button';if(secondary)b.className='secondary';b.addEventListener('click',fn);return b};
function showRecord(data,title){
 const box=el('article');box.className='record';box.append(el('h3',title??data.name??data.observation?.name??data.kind??'سجل'));
 const dl=el('dl');for(const [k,v] of Object.entries(data)){
  if(v===null||v===undefined)continue;dl.append(el('dt',fields[k]??k),el('dd',typeof v==='object'?JSON.stringify(v,null,2):typeof v==='boolean'?(v?'نعم':'لا'):v));
 }box.append(dl);return box;
}
function actions(box){const a=el('div');a.className='actions';box.append(a);return a}
function mutate(path,data,message){
 return run(async s=>{const r=await request(path,data,s);note(message+' — '+(r.status??'تم'));await load(s)});
}
function optionsControl(options){
 const input=el('select');
 for(const o of options){const n=el('option',o.label);n.value=o.value;input.append(n)}
 return input;
}
// Pick only live, rights-filtered records; the server still validates the
// selected identity, grant and evidence on submission.
function picker(f,resource,variant,controls,area){
 const wrap=el('div');wrap.className='picker';const label=el('label',f.label);
 const input=optionsControl([{value:'',label:'اختر من السجلات'}]);input.required=true;input.dataset.field=f.name;label.append(input);wrap.append(label);
 const isCatalog=['itemId','leftId','rightId','venueId'].includes(f.name);
 let query=null;
 if(isCatalog){const searchLabel=el('label','بحث بالاسم أو المعرف');query=el('input');query.type='search';query.maxLength=160;query.placeholder='اسم المكان أو معرفه';query.dataset.searchFor=f.name;searchLabel.append(query);wrap.append(searchLabel)}
 const status=el('p');status.className='muted';status.setAttribute('aria-live','polite');
 const reset=()=>{input.replaceChildren();const n=el('option','اختر من السجلات');n.value='';input.append(n);input.value=''};
 const lookup=button(isCatalog?'بحث في المكتبة':'تحميل الخيارات المتاحة',()=>run(async session=>{
  reset();status.textContent='جاري التحميل';
  let result;
  if(isCatalog){
   const q=query.value.trim();
   result=await request('/library/catalog',{limit:25,...(q?{query:q}:{}),...(f.name==='venueId'?{kind:'venue'}:{})},session);
  }else if(f.name==='policyId')result=await request('/library/sources',undefined,session);
  else if(f.name==='grantId')result=await request('/library/imagegrants',undefined,session);
  else{
   const itemId=controls.get('itemId')?.();
   if(!itemId){status.textContent='اختر السجل أولًا';return}
   result=await request('/library/evidenceoptions',{itemId,kind:variant},session);
   if(controls.get('itemId')?.()!==itemId)return;
  }
  if(session!==epoch||!wrap.isConnected)return;
  for(const r of result.items??[]){
   const title=isCatalog?[r.name,r.destination,r.kind==='session'?r.date:r.city,r.excluded?'مستبعد':null].filter(Boolean).join(' · '):
    f.name==='evidenceRef'?[r.kind,r.scope.join('، '),r.occurredAt].join(' · '):[r.id,r.host,r.pathPrefix,r.licenseLabel].filter(Boolean).join(' · ');
   const n=el('option',title+' — '+r.id);n.value=r.id;input.append(n);
  }
  status.textContent=result.nextOffset!==undefined&&result.nextOffset!==null?'أول 25 نتيجة؛ ضيّق البحث للاختيار من بقية السجلات':result.items?.length?'اختر نتيجة محددة':'لا توجد خيارات مطابقة';
 }),true);
 wrap.append(lookup,status);
 if(f.name==='itemId'&&resource==='badges')input.addEventListener('change',()=>{
  const ref=area.querySelector('[data-field="evidenceRef"]');
  if(ref){const n=el('option','اختر من السجلات');n.value='';ref.replaceChildren(n);ref.value=''}
 });
 // A new search for the item invalidates an earlier evidence selection too.
 if(f.name==='itemId'&&resource==='badges')lookup.addEventListener('click',()=>{const ref=area.querySelector('[data-field="evidenceRef"]');if(ref){const n=el('option','اختر من السجلات');n.value='';ref.replaceChildren(n)}});
 controls.set(f.name,()=>input.value);return wrap;
}
function proposalForm(container){
 if(!role(editors[section]))return;
 const resource=section,form=el('form');form.className='create';
 form.append(el('h3','طلب جديد'),el('p','أدخل المعلومات العامة فقط بعد مراجعة المصدر والحقوق. جميع أوقات UTC تُدخل بالتوقيت العالمي، لا بتوقيت جهازك.'));
 const choices=variants(resource);
 let variant=choices?.[0].value;
 const area=el('div');area.className='form-grid';
 let controls=new Map();
 function rebuild(){
  area.replaceChildren();controls=new Map();
  for(const f of formFields(resource,variant)){
   if(['itemId','leftId','rightId','venueId','policyId','grantId','evidenceRef'].includes(f.name)){area.append(picker(f,resource,variant,controls,area));continue}
   if(f.type==='checkboxes'){
    const fieldset=el('fieldset');fieldset.append(el('legend',f.label));const checkboxes=[];
    for(const o of f.options){const label=el('label'),input=el('input');input.type='checkbox';input.dataset.field=f.name;input.value=o.value;label.append(input,document.createTextNode(' '+o.label));fieldset.append(label);checkboxes.push(input)}
    controls.set(f.name,()=>checkboxes.filter(c=>c.checked).map(c=>c.value));area.append(fieldset);continue;
   }
   const label=el('label',f.label),input=f.type==='select'?optionsControl(f.options):el(f.type==='textarea'?'textarea':'input');
   if(f.type!=='select'&&f.type!=='textarea')input.type=f.type;
   input.dataset.field=f.name;input.required=!f.optional;if(f.max)input.maxLength=f.max;if(f.pattern)input.pattern=f.pattern;
   if(f.min!==undefined)input.min=String(f.min);if(f.maxValue!==undefined)input.max=String(f.maxValue);
   if(f.placeholder)input.placeholder=f.placeholder;if(f.defaultValue)input.value=f.defaultValue;
   if(['datetime-local','date','time','url'].includes(f.type)||f.pattern)input.dir='ltr';
   label.append(input);area.append(label);controls.set(f.name,()=>input.value);
  }
 }
 if(choices){const label=el('label','النوع'),input=optionsControl(choices);input.dataset.field='variant';label.append(input);form.append(label);input.addEventListener('change',()=>{variant=input.value;rebuild()})}
 rebuild();form.append(area,el('button','إرسال للمراجعة'));
 form.addEventListener('submit',e=>{
  e.preventDefault();if(!form.reportValidity())return;
  let data;try{data=formPayload(resource,variant,Object.fromEntries([...controls].map(([k,get])=>[k,get()])))}
  catch(e){note(e.message,true);return}
  mutate('/library/'+resource,data,'تم إرسال الطلب');
 });container.append(form);
}
function batchIntake(container){
 if(!role('library_editor'))return;
 const form=el('form');form.className='create';
 form.append(el('h3','إدخال دفعة من ملف جاهز'),el('p','ملف JSON من مصدر معتمد، حتى 50 مكانًا أو جلسة وبحجم لا يتجاوز 64 كيلوبايت. تنشأ مسودات منفصلة ولا يتم النشر مباشرة.'));
 const label=el('label','اختر ملف البيانات'),input=el('input');input.type='file';input.accept='.json,application/json';input.required=true;label.append(input);
 const submit=el('button','فحص وإرسال الدفعة');form.append(label,submit);
 form.addEventListener('submit',e=>{
  e.preventDefault();run(async session=>{
   const file=input.files?.[0];if(!file||file.size>65536)throw Error('ملف غير صالح أو أكبر من الحد المسموح');
   let data;try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))}catch{throw Error('صيغة الملف غير صحيحة')}
   if(session!==epoch)return;
   if(data?.version!==1||!Array.isArray(data.venues)||!Array.isArray(data.sessions)||Object.keys(data).some(k=>!['version','venues','sessions'].includes(k)))throw Error('بنية الملف غير صحيحة');
   const count=data.venues.length+data.sessions.length;
   if(count<1||count>50)throw Error('عدد السجلات يجب أن يكون من 1 إلى 50');
   if(!window.confirm('إرسال '+count+' سجل للمراجعة؟ لا يتم النشر تلقائيًا.'))return;
   const r=await request('/library/batches',data,session);
   await load(session);note('تم إنشاء '+r.staged+' مسودة، و'+r.alreadyPending+' سجل قيد المراجعة مسبقًا.');
  });
 });container.append(form);
}
function decisionData(resource,row,approve){
 if(resource==='drafts'){
  if(!approve)return null; // Draft rejection uses the structured reason selector.
  if(!window.confirm('هل راجعت المصدر وحقوق الاستخدام والمعلومات قبل الاعتماد؟'))return null;
  if(row.conflicts?.blocking){note('تعارض مانع للاعتماد؛ راجع المصدر وأعد تقديم مسودة صحيحة',true);return null}
  if(row.conflicts?.reviewToken&&!window.confirm('هل راجعت كل اختلاف ظاهر في السجل وتأكدت من صحة التغيير أو استقلال الجلسات؟'))return null;
  const match=row.matches?.some(x=>x.match==='possible_match_requires_review');
  if(match&&!window.confirm('توجد مطابقات محتملة. هل راجعتها وتأكدت من عدم الدمج الخاطئ؟'))return null;
  return {decision:'approve',reason:'source_verified',acknowledgeMatches:!!match,...(row.conflicts?.reviewToken?{conflictReviewToken:row.conflicts.reviewToken}:{})};
 }
 if(!approve)return {decision:'reject'};
 const confirmations={identities:{confirmSameEntity:true},exclusions:{confirmScope:true},evidence:{confirmDossierReviewed:true},badges:{confirmEvidence:true},images:{confirmRights:true,confirmIdentity:true}};
 const messages={identities:'هل تأكدت من أن السجلين يمثلان الفرع أو الجلسة نفسها؟',exclusions:'هل راجعت نطاق الاستبعاد وأسبابه ومدته؟',evidence:'هل اطلعت فعليًا على ملف الإثبات الأصلي؟',badges:'هل راجعت الدليل المعتمد ونطاق الشارة؟',images:'هل تحققت من حقوق الصورة ومطابقتها للمكان؟'};
 if(!window.confirm(messages[resource]))return null;
 return {decision:resource==='evidence'?'confirm':'approve',...confirmations[resource]};
}
function reviewRow(container,row,resource){
 const box=showRecord(row);container.append(box);
 if(!role(approvers[resource])||row.editorId===principal.id)return;
 const pending=row.status==='pending'||row.status==='stale';
 const revoke=['evidence','badges','images'].includes(resource)&&['confirmed','approved'].includes(row.status);
 if(pending){
  const a=actions(box);
  if(resource==='drafts'){
   const label=el('label','سبب الرفض'),reason=optionsControl(rejectionOptions);label.append(reason);a.append(label,button('رفض المسودة',()=>{if(window.confirm('تأكيد رفض المسودة؟'))mutate('/library/drafts/'+row.id+'/decision',{decision:'reject',reason:reason.value},'تم تسجيل الرفض')},true));
  }
  for(const approve of [true,false]){if(!approve&&resource==='drafts'||approve&&(row.status==='stale'||resource==='drafts'&&row.conflicts?.blocking))continue;a.append(button(approve?'اعتماد':'رفض',()=>{
   const payload=decisionData(resource,row,approve);if(payload)mutate('/library/'+resource+'/'+row.id+'/decision',payload,'تم تسجيل القرار');
  },!approve))}
 }else if(revoke)actions(box).append(button('سحب',()=>{if(window.confirm('تأكيد سحب الاعتماد؟'))mutate('/library/'+resource+'/'+row.id+'/revoke',{},'تم السحب')},true));
}
function render(data){
 const root=$('content');root.replaceChildren();$('pagination').hidden=true;$('catalog-filter').hidden=section!=='catalog';
 if(section==='catalog'){
  root.append(el('p','إجمالي النتائج: '+data.total));
  for(const r of data.items)root.append(showRecord(r));
  nextOffset=data.nextOffset;$('prev').disabled=offset===0;$('next').disabled=nextOffset===null;$('page-label').textContent='من '+(data.total?offset+1:0)+' إلى '+(offset+data.items.length)+' من '+data.total;$('pagination').hidden=false;return;
 }
 if(section==='quality'){
  const grid=el('div');grid.className='metric-grid';
  for(const [k,v] of Object.entries(data.totals)){const m=el('div');m.className='metric';m.append(el('strong',v??'غير متاح'),el('span',({observations:'السجلات',venues:'الأماكن',sessions:'الجلسات',verified:'متحققة',excluded:'مستبعدة',expiring:'قريبة الانتهاء',imageCovered:'بصور مرخصة'})[k]??k));grid.append(m)}
  root.append(grid,showRecord(data.workflow,'طلبات المراجعة'),el('h3','أولويات المعالجة'));
  for(const r of data.findings)root.append(showRecord(r,r.code));
  if(data.truncated)root.append(el('p','عرض أول 200 من '+data.findingCount));
  root.append(el('h3','المصادر'));for(const r of data.sources)root.append(showRecord(r,r.host));
  root.append(el('h3','أسباب رفض المسودات'));for(const r of data.rejectionReasons)root.append(showRecord(r));return;
 }
 if(section==='priorities'){
  const labels={respect_exclusion:'احترام قرار الاستبعاد',historical_session_only:'جلسة منتهية — للمراجعة التاريخية فقط',review_source_identity_conflict:'مراجعة تضارب هوية المصدر',review_parent_venue:'مراجعة المكان المرتبط',review_pending_draft:'مراجعة المسودة القائمة',review_source_permission:'مراجعة إذن المصدر',review_possible_identity:'مراجعة المطابقة المحتملة',prepare_new_draft:'إعداد مسودة جديدة',review_handoff_permission:'مراجعة إذن الترحيل',prepare_update_draft:'إعداد مسودة تحديث',recheck_observation:'إعادة التحقق',no_current_action:'لا إجراء حاليًا'};
  root.append(el('p','أولويات عمل إدارية، وليست تقييمًا للجودة أو عدد الزوار. حجم المخزون لا يقيس كامل التغطية السياحية.'),el('p','السجلات المفحوصة: '+data.examined+' · دون هوية قابلة للحفظ: '+data.aggregateOnlyDeliveries+' مرة تسليم'));
  if(data.truncated)root.append(el('p','النتائج محدودة بنطاق السجل المسترجع؛ لا تمثل ترتيبًا شاملًا لجميع الترشيحات.'));
  for(const r of data.items){
   const box=showRecord({...r,action:labels[r.action]??r.action},r.name+' — '+(labels[r.action]??r.action));root.append(box);
   if(r.canStage&&role('library_editor'))actions(box).append(button('إرسال للمراجعة',()=>{if(window.confirm('إرسال هذا الترشيح لمسودة مستقلة مع إعادة التحقق من المصدر؟'))mutate('/library/recommendations',{publicId:r.id},'نتيجة الترحيل')}));
  }
  if(!data.items.length)root.append(el('p','لا توجد ترشيحات قابلة للتقييم ضمن الحقوق السارية.'));return;
 }
 if(section==='recommendations'){
  root.append(el('p','عدد الهويات: '+data.distinctIdentities+' · مرات تسليم وليست زيارات'));
  for(const r of data.items){const box=showRecord(r);root.append(box);if(role('library_editor'))actions(box).append(button('ترحيل للمراجعة',()=>{if(window.confirm('إرسال الترشيح إلى مسودة إدارية؟'))mutate('/library/recommendations',{publicId:r.observation.id},'نتيجة الترحيل')}))}
  return;
 }
 proposalForm(root);
 if(section==='drafts')batchIntake(root);
 if(section==='exclusions'){
  for(const r of data.requests)reviewRow(root,r,'exclusions');
  root.append(el('h3','الاستبعادات السارية'));
  for(const r of data.active){const box=showRecord(r);root.append(box);if(role('library_approver'))actions(box).append(button('إعادة الإتاحة',()=>{if(window.confirm('هل راجعت سبب الاستبعاد وزواله؟'))mutate('/library/exclusions/'+r.id+'/revoke',{},'تم رفع الاستبعاد')},true))}return;
 }
 for(const r of data.items??[]){if(section==='audit')root.append(showRecord(r,r.action));else reviewRow(root,r,section)}
 if(!(data.items??[]).length)root.append(el('p','لا توجد سجلات في هذا القسم.'));
 if(section==='identities'&&role('library_approver')){
  const form=el('form');form.className='create';const label=el('label','معرف مجموعة الهوية المراد فكها');const input=el('input');input.required=true;label.append(input);form.append(label,el('button','فك الربط'));form.addEventListener('submit',e=>{e.preventDefault();if(window.confirm('هل راجعت مبرر فك الربط؟'))mutate('/library/identities/'+input.value.trim()+'/revoke',{},'تم فك الربط')});root.append(form);
 }
}
function filters(){const b={offset,limit:25};for(const k of ['query','destination','kind','status']){const v=$(k).value.trim();if(v)b[k]=v}return b}
async function load(s){
 const resource=section;const data=await request('/library/'+resource,resource==='catalog'?filters():undefined,s);
 if(s===epoch&&resource===section)render(data);
}
function select(resource){return run(async s=>{section=resource;offset=0;$('section-title').textContent=groups[resource];$('content').replaceChildren();$('pagination').hidden=true;$('catalog-filter').hidden=resource!=='catalog';for(const b of $('tabs').children)b.setAttribute('aria-current',String(b.dataset.resource===resource));await load(s)})}
$('login').addEventListener('submit',e=>{
 e.preventDefault();const value=$('token').value.trim();if(!/^[a-f0-9]{64}$/.test(value)){note('رمز الجلسة غير صالح',true);return}
 disconnect('');token=value;run(async s=>{
  principal=await request('/library/me',undefined,s);$('identity').textContent='الصلاحيات: '+principal.roles.join(' · ');$('workspace').hidden=false;$('logout').hidden=false;
  for(const resource of Object.keys(groups))if(allowed[resource].some(role)){const b=button(groups[resource],()=>select(resource),true);b.dataset.resource=resource;$('tabs').append(b)}
  section=Object.keys(groups).find(r=>allowed[r].some(role));$('section-title').textContent=groups[section];await load(s);note('متصل بجلسة الإدارة المحلية');
 });
});
$('logout').addEventListener('click',()=>disconnect());
$('refresh').addEventListener('click',()=>run(load));
$('catalog-filter').addEventListener('submit',e=>{e.preventDefault();offset=0;run(load)});
$('prev').addEventListener('click',()=>{if(!busy){offset=Math.max(0,offset-25);run(load)}});
$('next').addEventListener('click',()=>{if(!busy&&nextOffset!==null){offset=nextOffset;run(load)}});

// Acceptance waits until all module handlers are registered.
document.documentElement.dataset.libraryReady='true';
