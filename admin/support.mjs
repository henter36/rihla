// Local fixture client. No credential persistence, external requests or HTML
// interpolation. Every sensitive operation is authorized again by the API.
const el=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n};
const labels={pending:'بانتظار الإسناد',active:'قيد المعالجة',closed:'مغلقة',revoked:'مسحوبة',expired:'منتهية',generation:'توليد الجدول',schedule:'الجدول',route:'التنقل',booking_status:'حالة الحجز',technical:'تقنية',other:'أخرى',normal:'عادية',high:'عالية',critical:'حرجة',review:'تحتاج تحققًا',TIME_OVERLAP:'تعارض زمني',OUTSIDE_WINDOW:'خارج النافذة الزمنية',ROUTE_REVIEW_REQUIRED:'مراجعة التنقل مطلوبة',AVAILABILITY_NOT_CONFIRMED:'التوفر غير مؤكد'};
const label=x=>labels[x]??x;
const time=x=>Number.isSafeInteger(x)?String(Math.floor(x/60)).padStart(2,'0')+':'+String(x%60).padStart(2,'0'):'—';
let token='',profile=null,rows=[],selected=null,epoch=0,busy=false;
const notice=t=>{el('notice').textContent=t};
function clear(){
 epoch++;token='';profile=null;rows=[];selected=null;busy=false;
 el('token').value='';el('identity').textContent='';el('workspace').hidden=true;el('details').hidden=true;
 for(const id of ['metrics','cases','details'])el(id).replaceChildren();
}
async function api(path,data){
 const stamp=epoch;
 if(!token||!path.startsWith('/support/'))throw Error('SESSION');
 const r=await fetch(path,{method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)}),cache:'no-store',credentials:'omit',redirect:'error'});
 if(stamp!==epoch)throw Error('DISCARDED');
 if(r.status===401){clear();notice('انتهت الجلسة أو غير صالحة.');throw Error('SESSION')}
 if(!r.ok)throw Error('HTTP_'+r.status);
 const result=await r.json();if(stamp!==epoch)throw Error('DISCARDED');return result;
}
const button=(text,fn)=>{const b=node('button',text);b.type='button';b.addEventListener('click',()=>run(fn));return b};
async function run(fn){
 if(busy)return;busy=true;const stamp=epoch;
 try{await fn()}catch(e){if(stamp===epoch&&e.message!=='DISCARDED'){el('details').hidden=true;el('details').replaceChildren();selected=null;notice(e.message==='SESSION'?'انتهت الجلسة أو غير صالحة.':e.message==='HTTP_409'?'تغيرت الحالة أو إصدار الجدول. حدّث البيانات.':e.message==='HTTP_404'?'الطلب غير متاح أو غير مصرح به.':'تعذر إكمال العملية.')}}
 finally{if(stamp===epoch)busy=false}
}
function renderRows(){
 const list=el('cases'),metrics=el('metrics');list.replaceChildren();metrics.replaceChildren();
 for(const status of ['pending','active','closed','revoked','expired']){
  const m=node('div',undefined,'metric');m.append(node('strong',rows.filter(x=>x.status===status).length),node('span',label(status)));metrics.append(m);
 }
 const filter=el('filter').value;
 for(const c of rows.filter(x=>!filter||x.status===filter)){
  const item=node('div',undefined,'case'),txt=node('div');
  txt.append(node('strong',label(c.category)+' · '+label(c.status)),node('small',c.id),node('small','الأولوية: '+label(c.priority)));
  item.append(txt,button('فتح الحالة',async()=>{await open(c.id)}));list.append(item);
 }
 if(!list.children.length)list.append(node('p','لا توجد حالات مطابقة.','muted'));
}
async function refresh(){
 const r=await api('/support/cases');rows=r.cases;renderRows();el('workspace').hidden=false;
}
const role=r=>profile?.roles?.includes(r);
async function open(id){
 selected=id;const box=el('details');box.hidden=false;box.replaceChildren(node('p','تحميل الحالة…'));
 const path='/support/cases/'+encodeURIComponent(id),c=await api(path);
 box.replaceChildren(node('h2','تفاصيل الحالة'),node('p',label(c.category)+' · '+label(c.status)),node('p','رقم الحالة: '+c.id,'muted'));
 if(role('support_dispatch')&&c.status==='pending'){
  const input=node('input');input.placeholder='معرّف موظف الدعم';input.setAttribute('aria-label','معرّف موظف الدعم');
  const priority=node('select');priority.setAttribute('aria-label','الأولوية');for(const v of ['normal','high']){const o=node('option',label(v));o.value=v;priority.append(o)}
  box.append(input,priority,button('إسناد الحالة',async()=>{await api(path+'/assign',{staffId:input.value.trim(),priority:priority.value});await refresh();await open(id)}));
 }
 if(role('support')&&c.status==='active'&&c.staffId===profile.id){
  box.append(button('عرض الجدول',async()=>{const s=await api(path+'/schedule');renderSchedule(box,s)}),
   button('تحليل الإشكاليات',async()=>{const d=await api(path+'/diagnosis');renderDiagnosis(box,d,path,c.scopes.includes('propose_schedule'))}),
   button('نتائج المعالجات',async()=>renderProgress(box,await api(path+'/repair-progress'))),
   button('إغلاق الحالة',async()=>{if(!confirm('إغلاق الحالة ينهي صلاحية الاطلاع. هل تريد المتابعة؟'))return;await api(path+'/close',{});await refresh();await open(id)}));
 }
 if(role('traveler')&&c.ownerId===profile.id){
  box.append(button('سجل الاطلاع',async()=>renderHistory(box,(await api(path+'/access-history')).events)),
   button('المقترحات الواردة',async()=>renderRepairs(box,path,(await api(path+'/repairs')).repairs)));
  if(['active','pending'].includes(c.status))box.append(button('سحب الصلاحية',async()=>{if(!confirm('هل تريد سحب صلاحية الدعم؟'))return;await api(path+'/revoke',{});await refresh();await open(id)}));
 }
}
function output(box){
 box.querySelector('.output')?.remove();const out=node('div',undefined,'output');box.append(out);return out;
}
function renderSchedule(box,s){
 const out=output(box);out.append(node('h3','الجدول · الإصدار '+s.revision),node('p','عرض محدود؛ العناوين وأرقام الحجز محجوبة.','muted'));
 for(const d of s.days){out.append(node('h3',d.date+' · '+d.zone));
  for(const i of d.items){const line=node('div',undefined,'line');
   if(i.kind==='transition')line.append(node('span','انتقال · '+i.mode+' · '+time(i.earliestDeparture)+' – '+time(i.arrivalDeadline)));
   else line.append(node('strong',i.title),node('span',time(i.start)+' – '+time(i.start+i.duration)+(i.protected?' · محمي':'')));
   out.append(line);
  }
 }
}
function renderDiagnosis(box,d,path,canPropose){
 const out=output(box);out.append(node('h3','التشخيص · الإصدار '+d.revision),node('p','قواعد محلية؛ لا تأكيد حي للتوفر أو المسارات.','muted'));
 out.append(node('p','حرجة: '+d.counts.critical+' · عالية: '+d.counts.high+' · تحتاج تحققًا: '+d.counts.review));
 for(const f of d.findings){const line=node('div',undefined,'line '+(['critical','high','review'].includes(f.severity)?f.severity:'review'));line.append(node('strong',label(f.code)),node('span',f.dayAlias+' · '+label(f.severity)));out.append(line)}
 if(d.findingsTruncated)out.append(node('p','بعض النتائج غير معروضة.','muted'));
 if(canPropose)for(const x of d.candidates){
  const line=node('div',undefined,'line');line.append(node('p','مرشح زمني: '+x.itemAlias+' → '+time(x.start)),button('إرسال مقترح للمسافر',async()=>{
   if(!confirm('إرسال المقترح للمسافر للمراجعة، دون تطبيقه؟'))return;
   const {status,requiresValidation,...intent}=x;await api(path+'/repairs',intent);notice('تم تسجيل المقترح؛ لم يتغير الجدول.');await open(selected);
  }));out.append(line);
 }
}
const repairLabels={pending:'بانتظار قرارك',rejected:'مرفوض',handed_off:'بانتظار مراجعة التنقل',applied:'تم الحفظ',stale:'إصدار قديم'};
function renderProgress(box,result){
 const out=output(box);out.append(node('h3','نتائج المعالجات'),node('p','أعداد المقترحات فقط؛ لا تعرض تفاصيل الرحلة.','muted'));
 for(const k of ['pending','handed_off','applied','rejected'])out.append(node('p',repairLabels[k]+': '+result.counts[k],'line'));
}
function renderRepairs(box,path,repairs){
 const out=output(box);out.append(node('h3','مقترحات الدعم'),node('p','طلب مراجعة التنقل لا يغيّر جدولك. يلزم اعتماد منفصل بعد المراجعة.','muted'));
 for(const r of repairs){
  const line=node('div',undefined,'line');
  line.append(node('strong',r.activityTitle??r.itemAlias),node('p',(r.kind==='remove'?'إزالة النشاط':'تغيير التوقيت')+' · '+(repairLabels[r.status]??r.status)),node('p',(r.date?r.date+' · ':'')+time(r.beforeStart)+' → '+(r.kind==='remove'?'إزالة':time(r.start))),node('p','الإصدار '+r.baseRevision,'muted'));
  if(r.canRequestRouteReview)line.append(button('متابعة لمراجعة التنقل',async()=>{
   if(!confirm('فتح مراجعة التنقل لهذا المقترح دون تعديل الجدول؟'))return;
   await api(path+'/repair-decision',{repairId:r.id,decision:'review',baseRevision:r.baseRevision});
   await openRouteReview(box,path,r.id);
  }));
  if(r.canContinueRouteReview)line.append(button('استكمال مراجعة التنقل',async()=>openRouteReview(box,path,r.id)));
  if(r.canReject)line.append(button('رفض المقترح',async()=>{
   if(!confirm('رفض المقترح دون تغيير الجدول؟'))return;
   await api(path+'/repair-decision',{repairId:r.id,decision:'reject',baseRevision:r.baseRevision});
   renderRepairs(box,path,(await api(path+'/repairs')).repairs);
  }));
  out.append(line);
 }
 if(!repairs.length)out.append(node('p','لا توجد مقترحات.'));
}
async function openRouteReview(box,path,repairId){
 const routePath=path+'/repair-route-review/'+encodeURIComponent(repairId),template=await api(routePath);
 const out=output(box);
 out.append(node('h3','مراجعة التنقل · الإصدار '+template.baseRevision),
  node('p','هذه مراجعة اصطناعية للمشي فقط. اختر معرّفات الأماكن التجريبية وأكدها بنفسك؛ النتائج ليست بيانات خرائط حية.','muted'));
 const fields=[],result=node('div');let version=0;
 const changed=()=>{version++;result.replaceChildren()};
 for(const day of template.days){
  out.append(node('h3',day.date));
  for(const stop of day.stops){
   const line=node('div',undefined,'line'),input=node('input'),check=node('input');
   input.value=stop.placeId??'';input.placeholder='fixture-place-1';input.setAttribute('aria-label','معرّف المكان: '+stop.label);
   check.type='checkbox';check.setAttribute('aria-label','تأكيد المكان: '+stop.label);
   input.addEventListener('input',()=>{check.checked=false;changed()});check.addEventListener('change',changed);
   const confirmLabel=node('label',' تأكيد مطابقة المكان التجريبي');confirmLabel.prepend(check);
   line.append(node('strong',stop.label),input,confirmLabel);out.append(line);
   fields.push({dayId:day.dayId,stopId:stop.id,input,check});
  }
 }
 out.append(button('مراجعة المسارات التجريبية',async()=>{
  result.replaceChildren();
  const stamp=version;
  if(fields.some(x=>!x.check.checked||!/^fixture-[A-Za-z0-9_-]{1,100}$/.test(x.input.value.trim()))){result.append(node('p','أدخل معرّفًا تجريبيًا يبدأ بـ fixture- وأكد كل محطة.'));return}
  const selection={tripId:template.tripId,baseRevision:template.baseRevision,fingerprint:template.fingerprint,
   days:template.days.map(d=>({...d,stops:d.stops.map(stop=>{const x=fields.find(f=>f.dayId===d.dayId&&f.stopId===stop.id);return {...stop,placeId:x.input.value.trim(),confirmed:x.check.checked}})}))};
  let review;
  try{review=await api(routePath,selection)}catch(e){if(e.message==='HTTP_422'){result.append(node('p','تعذر اعتماد المسار التجريبي. راجع المحطات أو ارجع للمقترح.'));return}throw e}
  if(stamp!==version)return;
  if(!review.canApprove){result.append(node('p','المراجعة غير قابلة للاعتماد.'));return}
  result.append(node('p','اكتملت المراجعة الاصطناعية. لا ضمان للوصول أو التوفر الفعلي.'));
  result.append(button('اعتماد وحفظ الجدول التجريبي',async()=>{
   if(stamp!==version)return;
   if(!confirm('هل تعتمد تعديل الجدول بعد مراجعة المسارات التجريبية؟'))return;
   const saved=await api(path+'/repair-approve/'+encodeURIComponent(repairId),{reviewId:review.reviewId,acceptRepair:true});
   notice('تم حفظ الجدول، الإصدار '+saved.trip.revision+'؛ لم يُنفذ أي حجز.');
   renderRepairs(box,path,(await api(path+'/repairs')).repairs);
  }));
 }),result);
}
function renderHistory(box,events){
 const out=output(box);out.append(node('h3','سجل الاطلاع'));for(const e of events)out.append(node('p',e.action+' · '+e.outcome+' · '+new Date(e.at).toLocaleString('ar'),'line'));
 if(!events.length)out.append(node('p','لا توجد عمليات مسجلة.'));
}
el('connect').addEventListener('submit',e=>{e.preventDefault();const value=el('token').value.trim();clear();token=value;const stamp=epoch;run(async()=>{try{profile=await api('/support/me');el('identity').textContent='الصلاحيات: '+profile.roles.join('، ');await refresh();notice('تم الاتصال.')}catch(e){if(stamp===epoch){clear();notice('تعذر الاتصال أو رمز الجلسة غير صالح.')}throw e}})});
el('disconnect').addEventListener('click',()=>{clear();notice('تم مسح الجلسة من الواجهة فقط.')});
el('refresh').addEventListener('click',()=>run(async()=>{await refresh();if(selected)await open(selected)}));
el('filter').addEventListener('change',renderRows);
