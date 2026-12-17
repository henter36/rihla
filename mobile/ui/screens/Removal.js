// The partial web fixture stores only the pending decision identifiers in
// this tab. Recovery never sends another decision or trusts a missing visit.
import React,{useEffect,useRef,useState} from 'react';
import {ScrollView,View} from 'react-native';
import {Banner,Button,Card,Txt} from '../components';
const {color:c,size}=require('../tokens.cjs');
const fmt=require('../format.cjs');
const rm=require('../removal.cjs');
const clock=v=>'\u2066'+fmt.clock(v.start)+' – '+fmt.clock(v.start+v.durationMinutes)+'\u2069';
const muted={color:c.muted,fontSize:size.sm};
function Difference({preview}){
 const {before,after,visitId,unverifiedBefore,unverifiedAfter}=preview;
 const i=before.visits.findIndex(x=>x.id===visitId);
 const item=before.visits[i],next=after.visits[i],old=before.legs[i+1];
 const start=before.visits[i-1]?.title??'المبيت',end=next?.title??'المبيت';
 const prior=old.durationMinutes===null?'مدة غير متحققة':fmt.minutes(old.durationMinutes)+' تقديرية';
 return <>
  <Txt style={muted}>{before.city} · {fmt.dayDate(before.date)}</Txt>
  <Card>
   <Txt weight="bold" style={{color:c.dangerFg}}>ستُحذف هذه الزيارة</Txt>
   <Txt weight="bold">{item.title} · {clock(item)}</Txt>
   <Txt style={muted}>حاليًا من {item.title} إلى {end} · {prior}</Txt>
  </Card>
  <Card>
   <Txt weight="bold" style={{color:c.primary}}>بعد الحذف</Txt>
   <Txt>من {start} إلى {end}</Txt>
   <Banner text="انتقال غير متحقق. مدة الطريق غير معلومة."/>
   {next&&<Txt weight="semibold">{next.title} · {clock(next)} · يبقى الموعد نفسه</Txt>}
   <Txt>الانتقالات غير المتحققة من {unverifiedBefore} إلى {unverifiedAfter}</Txt>
  </Card>
  <Txt>تبقى الرحلة مسودة والمواعيد الثابتة محفوظة.</Txt>
  <Txt style={muted}>المعاينة صالحة لدقيقة. لم يُحفظ التغيير بعد.</Txt>
 </>;
}
function refusal(error){
 if(error.status===410)return 'انتهت صلاحية المعاينة. افتح الزيارة لمراجعتها من جديد.';
 if(error.status===409)return 'تغيّرت الرحلة أو حُسمت المعاينة. راجع أحدث نسخة.';
 if(error.status===422)return 'لا يمكن حذف الزيارة مع الحفاظ على المواعيد المحمية.';
 return 'تعذّر عرض التغيير بأمان. لم تُرسل أي موافقة.';
}
function target(model,visit){
 return {tripId:model.id,dayId:visit.dayId,visitId:visit.id,baseRevision:model.revision,action:'remove'};
}
export default function Removal({model,source,visit,onFinish,onBack}){
 const [pending,setPending]=useState(()=>rm.pending(model.id));
 const [preview,setPreview]=useState(null),[error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const active=useRef(false),lock=useRef(false);
 useEffect(()=>{
  active.current=true;
  return ()=>{active.current=false};
 },[]);
 useEffect(()=>{
  if(pending||!visit||preview||error)return;
  let current=true;
  const input=target(model,visit);
  source.post(rm.root+'preview',input).then(value=>{
   if(!rm.previewValid(value,input,model.referencePlan))throw new Error('preview');
   if(current)setPreview(value);
  }).catch(e=>{if(current)setError(refusal(e))});
  return ()=>{current=false};
 },[model,source,visit,pending,preview,error]);
 async function refresh(request,result){
  const fresh=await source.get('/trips/'+model.id+'/model');
  if(fresh?.id!==model.id||!Number.isSafeInteger(fresh.revision)||fresh.revision<model.revision||
    fresh.referencePlan?.version!==3||fresh.revision<(result?.revision??0))throw new Error('stale');
  if(!active.current)return;
  if(pending?.corrupt&&!rm.discardBroken(model.id,pending)){
   setError('تغيّر مرجع الطلب أو تعذّر مسحه. أعد فتح الرحلة للتحقق منه.');return;
  }
  if(!request){onFinish(fresh,visit?.dayId,'فُتحت أحدث نسخة. راجع البرنامج قبل أي تعديل جديد.');return}
  rm.forget(request);
  const message=result?.outcome==='saved'?'حُذفت الزيارة وحُفظت المسودة.':'لم يُحذف النشاط بهذا الطلب.';
  onFinish(fresh,request.dayId,message);
 }
 async function verifyReceipt(request,value){
  if(!rm.confirmed(value,request))throw new Error('unconfirmed');
  await refresh(request,value);
 }
 async function recover(){
  const {tripId,decisionId}=pending;
  const value=await source.post(rm.root+'recover',{tripId,decisionId});
  await verifyReceipt(pending,value);
 }
 async function run(task){
  if(lock.current)return;
  lock.current=true;setBusy(true);
  try{await task()}catch{
   if(active.current)setError(pending?.corrupt?'تعذّر تحديث الرحلة. بقي المرجع محفوظًا.':'تعذّر تأكيد النتيجة. تحقّق من الطلب نفسه قبل أي تعديل آخر.');
  }finally{
   lock.current=false;
   if(active.current)setBusy(false);
  }
 }
 async function decide(decision){
  const request={...target(model,visit),previewId:preview.previewId,decisionId:globalThis.crypto.randomUUID(),decision};
  if(!rm.remember(request)){setError('تعذّر حفظ مرجع القرار في هذا المتصفح. لم نرسل التغيير.');return}
  setPending(request);
  let value;
  try{value=await source.post(rm.root+'decide',request)}catch(e){
   if(![400,409,410,422].includes(e.status))throw e;
   rm.forget(request);
   setPending(null);setError(refusal(e));return;
  }
  await verifyReceipt(request,value);
 }
 const body=()=>{
  if(pending?.corrupt)return <>
   <Banner text="تعذّر قراءة مرجع التعديل السابق. لا نعرف إن كان قد حُفظ."/>
   <Txt>افتح أحدث نسخة لمراجعتها. لن نعيد إرسال الحذف.</Txt>
   {error!==''&&<Txt accessibilityRole="alert">{error}</Txt>}
   <Button title="فتح أحدث نسخة" disabled={busy} onPress={()=>run(()=>refresh())}/>
   <Button title="العودة إلى رحلاتي" variant="quiet" disabled={busy} onPress={onBack}/>
  </>;
  if(pending)return <>
   <Banner text={busy?'جارٍ التحقق من القرار…':error||'لم يصل تأكيد الحفظ. تحقّق من نتيجة القرار السابق.'}/>
   <Txt>لن نرسل الحذف مرة أخرى.</Txt>
   <Button title="تحقّق من نتيجة الحفظ" disabled={busy} onPress={()=>run(recover)}/>
   <Button variant="quiet" title="العودة إلى رحلاتي" disabled={busy} onPress={onBack}/>
  </>;
  if(error)return <>
   <Banner text={error}/>
   <Button title="فتح أحدث نسخة" disabled={busy} onPress={()=>run(()=>refresh())}/>
   <Button title="العودة إلى رحلاتي" variant="quiet" onPress={onBack}/>
  </>;
  if(!preview)return <Txt>جارٍ إعداد المعاينة…</Txt>;
  return <Difference preview={preview}/>;
 };
 return <View style={{flex:1}}>
  <ScrollView contentContainerStyle={{padding:14}}>
   <View style={{gap:8}}>
    <Txt weight="bold" accessibilityRole="header" aria-level={1} style={{fontSize:size.xl}}>{pending?'نتيجة طلب التعديل':'مراجعة الحذف'}</Txt>
    {body()}
   </View>
  </ScrollView>
  {preview&&!pending&&!error&&<View style={{gap:8,padding:12,borderTopWidth:1,borderColor:c.border,backgroundColor:c.surface}}>
   <Button title="اعتمد حذف الزيارة" disabled={busy} onPress={()=>run(()=>decide('approve'))}/>
   <Button title="احتفظ بالبرنامج الحالي" variant="outline" disabled={busy} onPress={()=>run(()=>decide('reject'))}/>
  </View>}
 </View>;
}
