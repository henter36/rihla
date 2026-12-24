import React,{useRef,useState} from 'react';
import {View} from 'react-native';
import {Banner,Button,Card,Txt} from './components';
import {DatePicker,TimePicker} from './Pickers';
const {endDate,previewRequest,zoneFor}=require('./new-trip-model.cjs');
const {contractNotes}=require('./general-traveler-fields.cjs');
const gap={gap:10};

function LocalTime({customZone,label,value,onChange,Field}){
 const set=(key,v)=>onChange({...value,[key]:v});
 return <View style={gap}>
  <DatePicker label={'تاريخ '+label} value={value.date} onChange={v=>set('date',v)}/>
  <TimePicker label={'وقت '+label} value={value.time} onChange={v=>set('time',v)}/>
  {customZone&&<Field label={'فرق توقيت '+label+' عن UTC'} placeholder="+03:00" value={value.offset} onChange={v=>set('offset',v)}/>}
 </View>;
}
function WindowFields({label,date,value,onChange,Field}){
 if(!value)return <Button variant="outline" title={'أضف وقت '+label} onPress={()=>onChange({from:{date,time:'',offset:''}})}/>;
 return <Card style={gap}>
  <Button variant="quiet" title={value.customZone?'استخدم توقيت البرنامج':'حدّد فرق توقيت '+label+' يدويًا'} onPress={()=>onChange({...value,customZone:!value.customZone,from:{...value.from,offset:''},to:value.to?{...value.to,offset:''}:null})}/>
  <LocalTime customZone={value.customZone} label={label} value={value.from} onChange={from=>onChange({...value,from})} Field={Field}/>
  {value.to&&<LocalTime customZone={value.customZone} label={'نهاية فترة '+label} value={value.to} onChange={to=>onChange({...value,to})} Field={Field}/>}
  <Button variant="quiet" title={(value.to?'احذف':'أضف')+' نهاية فترة '+label}
   onPress={()=>onChange({...value,to:value.to?null:{date:value.from.date,time:'',offset:value.from.offset}})}/>
  <Button variant="quiet" title={'احذف وقت '+label} onPress={()=>onChange(null)}/>
 </Card>;
}
export function PreviewFields({form,set,Field}){
 const field=(key,label,placeholder)=><Field label={label} value={form[key]??''} placeholder={placeholder} onChange={v=>set(key,v)}/>;
 return <Card style={gap}>
  <Txt weight="bold">تفاصيل السفر الاختيارية</Txt>
  {field('preferences','رغباتك وقيود الرحلة','مثلاً حد المشي أو المدن بالترتيب')}
  {field('budget','الميزانية المستهدفة للرحلة كاملة')}
  {field('currency','رمز العملة','SAR')}
  {form.origin?.trim()?field('originCountry','دولة المغادرة'):null}
  {field('returnCity','مدينة الوصول النهائية عند العودة')}
  {!form.appointmentZone&&zoneFor(form.destination)&&<Button variant="quiet" title={'استخدم توقيت '+zoneFor(form.destination)}
   onPress={()=>set('appointmentZone',zoneFor(form.destination))}/>}
  {field('appointmentZone','المنطقة الزمنية للبرنامج والمواعيد','Asia/Riyadh')}
  <Txt>الأوقات اختيارية وبتوقيت البرنامج. إذا اختلف توقيت السفر فحدّده يدويًا.</Txt>
  <WindowFields Field={Field} label="الوصول" date={form.startDate} value={form.arrival} onChange={v=>set('arrival',v)}/>
  <WindowFields Field={Field} label="المغادرة" date={endDate(form)} value={form.departure} onChange={v=>set('departure',v)}/>
  <Button variant="outline" title={form.dateLineCrossing?'إلغاء عبور خط التاريخ الدولي':'أعبر خط التاريخ الدولي'} onPress={()=>set('dateLineCrossing',form.dateLineCrossing?undefined:true)}/>
 </Card>;
}
function localWindow(point,unknown){
 if(!point)return unknown;
 const label=stamp=>stamp.slice(0,10)+' · '+stamp.slice(11,16)+' (UTC'+stamp.slice(19)+')';
 return point.earliest===point.latest?label(point.earliest):label(point.earliest)+' — '+label(point.latest);
}
function previewResult(reply,session){
 if(reply?.requestId!==session.requestId||reply.runId!==session.runId||reply.networkExecuted!==false||reply.dispatchApproved!==false)throw new Error();
 if(reply.status==='needs_contract'&&reply.contractGaps?.length)return contractNotes(reply.contractGaps).join(' ');
 if(reply.status!=='preview'||reply.contractGaps?.length!==0)throw new Error();
 return 'تمت معاينة المدخلات دون إرسالها إلى النموذج. يمكنك تعديلها.';
}
export function PreviewAction({form,session,locked,onLock,onDraft}){
 const lock=useRef(false);
 const [busy,setBusy]=useState(false),[result,setResult]=useState(null);
 let input,problem;
 try{input=previewRequest(form,session.requestId)}catch(e){problem=e.message}
 const key=JSON.stringify(input);
 async function preview(){
  if(lock.current||!input||(result!=null&&result.key===key&&!result.failed))return;
  lock.current=true;setBusy(true);
  try{
   const reply=await session.preview(input);
   setResult({key,message:previewResult(reply,session),binding:reply.status==='preview'?reply.binding:null});
  }catch{
   setResult({key,failed:true,message:'تعذرت معاينة الطلب. راجع البيانات والتوقيت المحلي.'});
  }finally{lock.current=false;setBusy(false)}
 }
 const current=result&&result.key===key?result:null;
 const [pending,setPending]=useState('');
 async function execute(recover){
  if(lock.current)return;
  lock.current=true;setBusy(true);setPending('');onLock(true);
  try{
   const state=recover?await session.resume(await session.recover()):await session.run(input,current.binding);
   if(state.status==='session_open'){
    onLock(false);setResult(null);setPending('لم يثبت الطلب. يمكنك تعديل المدخلات.');return;
   }
   if(state.status!=='completed'){
    setPending('لم تكتمل النتيجة بعد. يمكنك التحقق دون تكرار الطلب.');return;
   }
   onDraft(await session.read());
  }catch{
   setPending('تعذر التحقق من النتيجة. استرجع الطلب نفسه دون إعادة إرساله.');
  }finally{lock.current=false;setBusy(false)}
 }
 if(locked)return <View style={gap}>
  <Txt>{pending||'نتحقق من البرنامج التجريبي دون اتصال بالمزود.'}</Txt>
  <Button title="استرجع الطلب السابق دون بحث جديد" disabled={busy} onPress={()=>execute(true)}/>
 </View>;
 return <View style={gap}>
  <Txt>محاكاة مجانية ببرنامج اصطناعي. يمكنك تعديل التفاصيل حتى الضغط على «اقترح البرنامج». لا حجز ولا دفع.</Txt>
  {input&&<Txt>{input.startDate} — {input.endDate} · {input.planning.zone||'التوقيت غير محدد'}{'\n'}
   {input.origin||'الانطلاق غير محدد'} · {input.travelerScenario?.returnCity||'العودة غير محددة'}{'\n'}
   {localWindow(input.travelerScenario?.arrival,'الوصول غير محسوم')} · {localWindow(input.travelerScenario?.departure,'المغادرة غير محسومة')}{'\n'}
   {input.planning.basePlace||'المبيت غير محدد'} · التكلفة غير مؤكدة</Txt>}
  {pending!==''&&<Banner tone="info" text={pending}/>}
  {current?.binding?<Button title="اقترح البرنامج" disabled={busy} onPress={()=>execute(false)}/>:
   <Button title="عاين مدخلات الرحلة" disabled={busy||!!problem} onPress={preview}/>}
  {problem&&<Banner tone="warn" text={problem}/>}
  {!problem&&current&&<Banner tone="info" text={current.message}/>}
 </View>;
}
