// Same-origin local console. All data rendered as text, credentials in memory.
const $=id=>document.getElementById(id);
const el=(tag,value)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=String(value);return n};
const groups={catalog:'المكتبة',quality:'الجودة',recommendations:'الترشيحات',drafts:'المسودات',identities:'المطابقة',exclusions:'الاستبعاد',evidence:'الأدلة',badges:'الشارات',images:'الصور',audit:'التدقيق'};
const allowed={catalog:['library_editor','library_approver','evidence_editor','evidence_approver','image_editor','image_approver'],quality:['library_editor','library_approver'],recommendations:['library_editor','library_approver'],drafts:['library_editor','library_approver'],identities:['library_editor','library_approver'],exclusions:['library_editor','library_approver'],evidence:['evidence_editor','evidence_approver'],badges:['library_editor','library_approver'],images:['image_editor','image_approver'],audit:['library_audit']};
const editors={drafts:'library_editor',identities:'library_editor',exclusions:'library_editor',evidence:'evidence_editor',badges:'library_editor',images:'image_editor'};
const approvers={drafts:'library_approver',identities:'library_approver',exclusions:'library_approver',evidence:'evidence_approver',badges:'library_approver',images:'image_approver'};
const templates={drafts:{version:1,venues:[],sessions:[]},identities:{leftId:'',rightId:'',basis:'verified_branch_identity'},exclusions:{itemId:'',reason:'safety_review',until:''},evidence:{itemId:'',kind:'verified',scope:['identity'],occurredAt:'',basis:'official_source_checked',dossierRef:''},badges:{itemId:'',kind:'verified',evidenceRef:'',reason:'source_checked'},images:{itemId:'',grantId:'',url:'',sourceUrl:'',attribution:'',dossierRef:'',quality:3,expiresAt:''}};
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
function proposalForm(container){
 if(!role(editors[section]))return;
 const form=el('form');form.className='create';const label=el('label','طلب جديد (حقول JSON مقيدة؛ تحقق من الأدلة والحقوق أولًا)');const area=el('textarea');area.value=JSON.stringify(templates[section],null,2);label.append(area);form.append(label,el('button','إرسال للمراجعة'));
 const resource=section;form.addEventListener('submit',e=>{e.preventDefault();let data;try{data=JSON.parse(area.value)}catch{note('صيغة JSON غير صحيحة',true);return}mutate('/library/'+resource,data,'تم إرسال الطلب')});container.append(form);
}
function decisionData(resource,row,approve){
 if(resource==='drafts'){
  if(!approve){const reason=window.prompt('سبب الرفض: insufficient_evidence / duplicate / identity_uncertain / other','insufficient_evidence');return ['insufficient_evidence','duplicate','identity_uncertain','other'].includes(reason)?{decision:'reject',reason}:null}
  const match=row.matches?.some(x=>x.match==='possible_match_requires_review');
  if(match&&!window.confirm('توجد مطابقات محتملة. هل راجعتها وتأكدت من عدم الدمج الخاطئ؟'))return null;
  return {decision:'approve',reason:'source_verified',acknowledgeMatches:!!match};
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
  for(const approve of [true,false]){if(approve&&row.status==='stale')continue;a.append(button(approve?'اعتماد':'رفض',()=>{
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
 if(section==='recommendations'){
  root.append(el('p','عدد الهويات: '+data.distinctIdentities+' · مرات تسليم وليست زيارات'));
  for(const r of data.items){const box=showRecord(r);root.append(box);if(role('library_editor'))actions(box).append(button('ترحيل للمراجعة',()=>{if(window.confirm('إرسال الترشيح إلى مسودة إدارية؟'))mutate('/library/recommendations',{publicId:r.observation.id},'نتيجة الترحيل')}))}
  return;
 }
 proposalForm(root);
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
