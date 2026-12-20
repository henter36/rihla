import React,{useRef,useState} from 'react';
import {View} from 'react-native';
import {Button,Card,Txt} from './components';
import {TimePicker} from './Pickers';
const {clock,minutes}=require('./format.cjs');

function Review({impact}){
 return <View style={{gap:6}}>
  <Txt weight="bold">من {clock(impact.previousStart)} إلى {clock(impact.proposedStart)}، وتنتهي الزيارة {clock(impact.proposedEnd)}.</Txt>
  <Txt>الوقت المتبقي بعد الانتقال إلى {impact.nextActivityId?'الموعد التالي':'نهاية اليوم'} هو {minutes(impact.gapMinutes)}.</Txt>
  {impact.nextProtected&&<Txt>يبقى الموعد الثابت في وقته.</Txt>}
  <Txt>مدة الانتقال تقديرية. تحقّق من ساعات الزيارة قبل الحفظ.</Txt>
 </View>;
}
function failure(error){
 if(error?.status===422)return 'يتعذر اعتماد هذا الوقت مع مواعيد اليوم وانتقالاته. اختر وقتًا آخر.';
 if(error?.status===409)return 'تغيّر البرنامج. أعد فتح الرحلة من «رحلاتي».';
 return 'تعذّرت معاينة التعديل. تحقق من الاتصال.';
}
export default function SavedVisitEdit({edit,visit,onClose}){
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
   setMessage(change?'تعذّر تأكيد الحفظ. أعد فتح الرحلة من «رحلاتي» للتحقق.':failure(error));
  }finally{
   lock.current=false;setBusy(false);
  }
 }
 const nextAction=change?'حفظ التعديل':'معاينة التعديل';
 const action=checking?'تحقق من الحفظ':nextAction;
 return <Card style={{gap:12}}>
  <Txt weight="bold">{visit.title}</Txt>
  {change?<Review impact={change.impact}/>:<TimePicker label="بداية الزيارة" value={value} onChange={v=>{if(!lock.current){setValue(v);setMessage('')}}}/>}
  <View accessibilityLiveRegion="polite">{message!==''&&<Txt>{message}</Txt>}</View>
  <Button title={busy?'جارٍ التحقق…':action} disabled={busy||(!change&&value===clock(visit.start))} onPress={run}/>
  {change&&!checking&&<Button title="اختيار وقت آخر" variant="quiet" disabled={busy} onPress={()=>setChange(null)}/>}
  <Button variant="outline" title="إغلاق المعاينة" disabled={busy} onPress={onClose}/>
 </Card>;
}
