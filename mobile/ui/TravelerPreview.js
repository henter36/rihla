import React,{useEffect,useRef,useState} from 'react';
import {View} from 'react-native';
import {Banner,Button,Card,Txt} from './components';
import {DatePicker,TimePicker} from './Pickers';
const {endDate,previewRequest,zoneFor}=require('./new-trip-model.cjs');
const {contractNotes}=require('./general-traveler-fields.cjs');
const {proposalState}=require('./general-proposal.cjs');
const {resumable}=require('./general-identity.cjs');
const {fullDate}=require('./format.cjs');
const {needsPeriod,flexibleRequest}=require('./general-entry.cjs');
const gap={gap:10};

function LocalTime({customZone,label,value,onChange,Field}){
 const set=(key,v)=>onChange({...value,[key]:v});
 return <View style={gap}>
  <DatePicker label={'تاريخ '+label} value={value.date} onChange={v=>set('date',v)}/>
  <TimePicker label={'وقت '+label} value={value.time} onChange={v=>set('time',v)}/>
  {customZone&&<Field label={'فرق توقيت '+label+' عن UTC'} placeholder="+03:00" value={value.offset} onChange={v=>set('offset',v)}/>}
 </View>;
}
export function WindowFields({label,date,value,onChange,Field}){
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
 const label=stamp=>fullDate(stamp.slice(0,10))+' · '+stamp.slice(11,16)+' (UTC'+stamp.slice(19)+')';
 return point.earliest===point.latest?label(point.earliest):label(point.earliest)+' — '+label(point.latest);
}
function progressMessage(state){
 if(resumable(state))return 'ثبّتنا تفاصيل رحلتك. يمكنك إكمال الطلب نفسه دون إعادة إدخالها.';
 if(state.recoveryOnly&&state.status!=='completed')return 'هذه الجلسة للاسترجاع فقط. لم تكتمل نتيجة الطلب بعد.';
 if(state.status==='needs_contract')return contractNotes(state.contractGaps).join(' ');
 if(state.status==='session_open')return 'لم يُثبّت الطلب. راجع التفاصيل والأوقات المحلية.';
 if(state.status==='completed')return 'برنامجك جاهز للاسترجاع.';
 if(state.status==='unknown_outcome')return 'لم يتضح مصير الطلب. يمكنك التحقق دون تكرار الإعداد.';
 return 'لم تكتمل النتيجة بعد. يمكنك التحقق دون تكرار الطلب.';
}
function Elapsed(){
 const [seconds,show]=useState(0);
 useEffect(()=>{
  const start=Date.now();
  const interval=setInterval(()=>show(Math.floor((Date.now()-start)/1000)),1000);
  return ()=>clearInterval(interval);
 },[]);
 return <Card style={gap}>
  <Txt weight="bold">نعدّ برنامج رحلتك</Txt>
  <Txt>مضى {seconds} ثانية</Txt>
  <Txt>بعد تثبيت الطلب يمكنك مغادرة الصفحة والعودة لاسترجاع النتيجة دون إرسال جديد.</Txt>
 </Card>;
}
export function PreviewAction({form:fields,session,locked,onLock,onDraft}){
 const form=fields.choices?require('./request-choices.cjs').forSubmission(fields,zoneFor(fields.destination,true)):fields;
 const lock=useRef(false);
 const [busy,setBusy]=useState(false);
 let input,problem;
 const flexible=needsPeriod(form);
 try{input=flexible?flexibleRequest(form,session.requestId):previewRequest(form,session.requestId)}catch(e){problem=e.message}
 const [pending,setPending]=useState('');
 const [ready,setReady]=useState(resumable(session.initial)?session.initial:null);
 async function execute(action){
  if(lock.current)return;
  lock.current=true;setBusy(true);setPending('');onLock(true);
  try{
   const state=await proposalState(session,input,action,ready);
   setReady(resumable(state)?state:null);
   if(state.status==='completed'){onDraft(await session.read());return}
   if(!state.recoveryOnly&&state.locked===false)onLock(false);
   setPending(flexible&&state.status==='session_open'?'لم يقبل المشغّل طلب الفترة المرنة. لم يبدأ البحث، وتفاصيلك باقية للتعديل.':progressMessage(state));
  }catch{
   setReady(null);
   setPending('تعذر التحقق من النتيجة. استرجع الطلب نفسه دون إعادة إرساله.');
  }finally{lock.current=false;setBusy(false)}
 }
 if(locked&&busy&&form.choices)return <Elapsed/>;
 if(locked)return <View style={gap}>
  <Txt>{busy?'نعدّ برنامجك ونراجع أوقات الرحلة…':pending||progressMessage(session.initial)}</Txt>
  {!busy&&<Button title={ready?'أكمل الطلب نفسه':'استرجع الطلب السابق دون بحث جديد'} onPress={()=>execute(ready?'resume':'read')}/>}
 </View>;
 return <View style={gap}>
  {form.choices?<Txt>{session.notice}</Txt>:<Card style={{gap:8,backgroundColor:'#e6f5ee'}}>
  <Txt weight="bold">{input?.destination||(input?'الوجهة مفتوحة للاقتراح':'ملخص الرحلة')}</Txt>
  {flexible&&<Txt>سيظهر اقتراح الفترة وسبب اختيارها مع البرنامج. لا حجز تلقائي.</Txt>}
  {!flexible&&input&&<Txt>{fullDate(input.startDate)} — {fullDate(input.endDate)} · {input.planning.zone||'التوقيت غير محدد'}{'\n'}
   {input.origin||'الانطلاق غير محدد'} · {input.travelerScenario?.returnCity||'العودة غير محددة'}{'\n'}
   {localWindow(input.travelerScenario?.arrival,'الوصول غير محسوم')} · {localWindow(input.travelerScenario?.departure,'المغادرة غير محسومة')}{'\n'}
   {input.planning.basePlace||'المبيت غير محدد'} · التكلفة غير مؤكدة</Txt>}
  <Txt>{session.notice}</Txt>
  </Card>}
  {pending!==''&&<Banner tone="info" text={pending}/>}
  <Button title="اقترح البرنامج" disabled={busy||!!problem} onPress={()=>execute('new')}/>
  {problem&&<Banner tone="warn" text={problem}/>}
 </View>;
}
