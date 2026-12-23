import React,{useState} from 'react';
import {View} from 'react-native';
import {Button,Card,Txt} from './components';
import SavedVisitEdit from './SavedVisitEdit';
import {TimePicker} from './Pickers';
const {clock,minutes}=require('./format.cjs');
const {flexibleVisit,previewVisit}=require('./visit-window.cjs');
const {pendingTransfer}=require('./visit-edit-view.cjs');
const {color:c}=require('./tokens.cjs');

function Impact({result}){
 if(result.error)return <Txt style={{color:c.warnFg}}>{result.error}</Txt>;
 return <View style={{gap:6}}>
  <Txt weight="bold">تغيير البداية من {result.from} إلى {result.to}</Txt>
  <Txt>تنتهي الزيارة {result.end}، ثم انتقال مدته {result.travel}.</Txt>
  <Txt>الوصول التقديري إلى {result.target} عند {result.arrival}.</Txt>
  <Txt>{result.gap?'الوقت المتبقي قبل الموعد '+minutes(result.gap):'الوصول في الموعد تمامًا دون وقت احتياطي.'}</Txt>
  <Txt style={{color:result.outsideHours?c.warnFg:c.muted}}>{result.outsideHours?'الوقت خارج ساعات الزيارة المذكورة.':'تحقق من ساعات الزيارة وتوفر الحجز قبل تغيير وقتك.'}</Txt>
 </View>;
}

// Keep only the proposed clock value. Always derive the impact from the displayed day.
export default function VisitTimePreview({day,id,edit}){
 const [value,setValue]=useState(null);
 const visit=flexibleVisit(day,id);
 if(!visit)return null;
 if(value===null)return <>
  {edit&&pendingTransfer(day,id)&&<Txt style={{color:c.warnFg}}>وقت أحد الانتقالات المرتبطة بهذه الزيارة غير محدد. قد تحتاج إلى اختيار زيارة أخرى للتعديل.</Txt>}
  <Button variant="quiet" title="معاينة وقت آخر" accessibilityHint={visit.title} onPress={()=>setValue(clock(visit.start))}/>
 </>;
 if(edit)return <SavedVisitEdit day={day} edit={edit} visit={visit} onClose={()=>setValue(null)}/>;
 return <Card style={{gap:12}}>
  <Txt weight="bold">{visit.title}</Txt>
  <Txt style={{color:c.muted}}>معاينة فقط. حفظ التعديل غير متاح حاليًا، ولن يتغير برنامجك.</Txt>
  <TimePicker label="بداية الزيارة" value={value} onChange={setValue}/>
  <View accessibilityLiveRegion="polite"><Impact result={previewVisit(day,id,value)}/></View>
  <Button variant="outline" title="إغلاق المعاينة" onPress={()=>setValue(null)}/>
 </Card>;
}
