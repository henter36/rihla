import React,{useRef,useState} from 'react';
import {View} from 'react-native';
import {Button,Card,Txt} from './components';
import {TimePicker} from './Pickers';
const {clock,minutes}=require('./format.cjs');
const {visitPreviewError}=require('./visit-readback.cjs');

const {visitReview}=require('./visit-edit-view.cjs');

function Gap({impact}){
 if(impact.gapMinutes===null)return <Txt>وقت الانتقال غير محدد. لن يغيّر تعديل الزيارة أوقات التنقل.</Txt>;
 if(impact.gapBeforeTransfer)return <Txt>الوقت بين نهاية الزيارة وبدء الانتقال التالي هو {minutes(impact.gapMinutes)}.</Txt>;
 return <Txt>الوقت المتبقي بعد الانتقال إلى {impact.nextActivityId?'الموعد التالي':'نهاية اليوم'} هو {minutes(impact.gapMinutes)}.</Txt>;
}
function Review({impact,day,id}){
 const {transfers,protectedTimes}=visitReview(day,id,impact);
 return <View style={{gap:6}}>
  <Txt weight="bold">من {clock(impact.previousStart)} إلى {clock(impact.proposedStart)}، وتنتهي الزيارة {clock(impact.proposedEnd)}.</Txt>
  <Gap impact={impact}/>
  <Txt weight="semibold">أوقات التنقل بالتوقيت المحلي</Txt>
  {transfers.map(row=><View key={row.id} style={{gap:3}}>
   <Txt weight="semibold">{row.label}</Txt>
   {row.previous&&<Txt>{row.previous}</Txt>}
   <Txt>{row.current}</Txt>
  </View>)}
  {protectedTimes.map(row=><Txt key={row.id} weight="semibold">{row.text}</Txt>)}
  <Txt>مدة الانتقال تقديرية. تحقّق من ساعات الزيارة قبل الحفظ.</Txt>
 </View>;
}
export default function SavedVisitEdit({edit,day,visit,onClose}){
 const [value,setValue]=useState(clock(visit.start));
 const [change,setChange]=useState(null);
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 const [checking,setChecking]=useState(false);
 const lock=useRef(false);
 async function run(){
  if(lock.current)return;
  lock.current=true;
  setBusy(true);setMessage('');edit.onBegin();
  try{
   if(!change){
    const [hours,mins]=value.split(':').map(Number);
    setChange(await edit.api.preview(edit.model,visit.id,hours*60+mins));
    return;
   }
   setChecking(true);
   const saved=await edit.api.save(change);
   if(saved)edit.onUpdated(saved,'حُفظ وقت الزيارة في «رحلاتي».');
   else setMessage('لم نتمكن من تأكيد التغيير. تحقق من النسخة المحفوظة دون إعادة الإرسال.');
  }catch(error){
   setMessage(change?'تعذّر تأكيد الحفظ. أعد فتح الرحلة من «رحلاتي» للتحقق.':visitPreviewError(error));
  }finally{
   lock.current=false;setBusy(false);
  }
 }
 const nextAction=change?'حفظ التعديل':'معاينة التعديل';
 const action=checking?'تحقق من الحفظ':nextAction;
 return <Card style={{gap:12}}>
  <Txt weight="bold">{visit.title}</Txt>
  {change?<Review impact={change.impact} day={day} id={visit.id}/>:<TimePicker label="بداية الزيارة" value={value} onChange={v=>{if(!lock.current){setValue(v);setMessage('')}}}/>}
  <View accessibilityLiveRegion="polite">{message!==''&&<Txt>{message}</Txt>}</View>
  <Button title={busy?'جارٍ التحقق…':action} disabled={busy||(!change&&value===clock(visit.start))} onPress={run}/>
  {change&&!checking&&<Button title="اختيار وقت آخر" variant="quiet" disabled={busy} onPress={()=>setChange(null)}/>}
  <Button variant="outline" title="إغلاق المعاينة" disabled={busy} onPress={onClose}/>
 </Card>;
}
