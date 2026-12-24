import React,{useRef,useState} from 'react';
import {View} from 'react-native';
import {Banner,Button,Card,Txt} from './components';
import {DatePicker,TimePicker} from './Pickers';
const {endDate,previewRequest}=require('./new-trip-model.cjs');
const {contractNotes}=require('./general-traveler-fields.cjs');
const gap={gap:10};

function LocalTime({label,value,onChange,Field}){
 const set=(key,v)=>onChange({...value,[key]:v});
 return <View style={gap}>
  <DatePicker label={'تاريخ '+label} value={value.date} onChange={v=>set('date',v)}/>
  <TimePicker label={'وقت '+label} value={value.time} onChange={v=>set('time',v)}/>
  <Field label={'فرق توقيت '+label+' عن UTC'} placeholder="+03:00" value={value.offset} onChange={v=>set('offset',v)}/>
 </View>;
}
function WindowFields({label,date,value,onChange,Field}){
 if(!value)return <Button variant="outline" title={'أضف وقت '+label} onPress={()=>onChange({from:{date,time:'',offset:''}})}/>;
 return <Card style={gap}>
  <LocalTime label={label} value={value.from} onChange={from=>onChange({...value,from})} Field={Field}/>
  {value.to&&<LocalTime label={'نهاية فترة '+label} value={value.to} onChange={to=>onChange({...value,to})} Field={Field}/>}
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
  {field('appointmentZone','المنطقة الزمنية للبرنامج والمواعيد','Asia/Riyadh')}
  <Txt>أدخل الأوقات المحلية فقط إن كنت تعرفها. لا نستخدم توقيت جهازك.</Txt>
  <WindowFields Field={Field} label="الوصول" date={form.startDate} value={form.arrival} onChange={v=>set('arrival',v)}/>
  <WindowFields Field={Field} label="المغادرة" date={endDate(form)} value={form.departure} onChange={v=>set('departure',v)}/>
  <Button variant="outline" title={form.dateLineCrossing?'إلغاء عبور خط التاريخ الدولي':'أعبر خط التاريخ الدولي'} onPress={()=>set('dateLineCrossing',form.dateLineCrossing?undefined:true)}/>
 </Card>;
}
function previewResult(reply,session){
 if(reply?.requestId!==session.requestId||reply.runId!==session.runId||reply.networkExecuted!==false||reply.dispatchApproved!==false)throw new Error();
 if(reply.status==='needs_contract'&&reply.contractGaps?.length)return contractNotes(reply.contractGaps).join(' ');
 if(reply.status!=='preview'||reply.contractGaps?.length!==0)throw new Error();
 return 'تمت معاينة المدخلات دون إرسالها إلى النموذج. يمكنك تعديلها.';
}
export function PreviewAction({form,session}){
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
   setResult({key,message:previewResult(reply,session)});
  }catch{
   setResult({key,failed:true,message:'تعذرت معاينة الطلب. راجع البيانات والتوقيت المحلي.'});
  }finally{lock.current=false;setBusy(false)}
 }
 return <View style={gap}>
  <Txt>معاينة مجانية فقط. لا يُنشأ برنامج ولا يُنفّذ حجز.</Txt>
  <Button title="عاين مدخلات الرحلة" disabled={busy||!!problem} onPress={preview}/>
  {problem&&<Banner tone="warn" text={problem}/>}
  {!problem&&result!=null&&result.key===key&&<Banner tone="info" text={result.message}/>}
 </View>;
}
