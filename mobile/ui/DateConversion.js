import React,{useRef,useState} from 'react';
import {View,StyleSheet} from 'react-native';
import {Txt,Button} from './components';
import {DatePicker} from './Pickers';
const {fullDate}=require('./format.cjs');
const {localToday}=require('./picker-model.cjs');
const {color:c,size,radius}=require('./tokens.cjs');
const {compareDates,acceptDates,resumeDates,comparisonRows}=require('./date-conversion.cjs');

function Rows({items}){
 return comparisonRows(items).map(({item,key})=><Txt key={key}>{item}</Txt>);
}
function Plan({title,plan}){
 return <View style={s.card}>
  <Txt weight="bold" style={s.heading}>{title}</Txt>
  <Txt weight="semibold">{plan.period}</Txt>
  <Txt>الذهاب · {plan.outbound}</Txt>
  <Rows items={plan.intercity}/>
  <Txt>العودة · {plan.return}</Txt>
  <Txt weight="semibold">{plan.lodging.length?'المبيت':'المبيت غير محدد'}</Txt>
  <Rows items={plan.lodging}/>
  {!plan.days.length&&<Txt>لم يرد جدول يومي</Txt>}
  {comparisonRows(plan.days).map(({item:day,key})=><View key={key} style={s.day}>
   <Txt weight="semibold">{day.date} · {day.city}</Txt>
   {day.empty&&<Txt>اليوم غير مكتمل</Txt>}
   <Rows items={day.entries}/>
   <Txt>المبيت · {day.overnight}</Txt>
  </View>)}
  {!!plan.question&&<Txt>{plan.question}</Txt>}
  <Rows items={plan.unresolved}/>
 </View>;
}
function Comparison({result}){
 const {summary,allowed}=result;
 return <>
  <Txt weight="bold" style={s.heading}>قارن البرنامجين</Txt>
  <Txt>لم تتغير المسودة المحفوظة. راجع المواعيد وخيارات السفر والمبيت قبل اعتماد التواريخ.</Txt>
  {!allowed&&<Txt style={s.error}>يتعذر اعتماد البرنامج المقترح. راجع المواعيد والتفاصيل التي تحتاج استكمالًا.</Txt>}
  <Rows items={summary.conflicts}/><Rows items={summary.warnings}/>
  <Plan title="المسودة المحفوظة" plan={summary.saved}/>
  {!!summary.priorEdits.length&&<View style={s.card}>
   <Txt weight="bold">تعديلاتك السابقة</Txt>
   {comparisonRows(summary.priorEdits).map(({item:edit,key})=><View key={key} style={s.day}>
    <Txt weight="semibold">{edit.label}</Txt>
    {!!edit.before&&<Txt>قبل · {edit.before}</Txt>}
    {!!edit.after&&<Txt>بعد · {edit.after}</Txt>}
   </View>)}
  </View>}
  <Plan title="البرنامج المقترح بالتواريخ الجديدة" plan={summary.suggested}/>
 </>;
}
function Selection({range,setRange}){
 const pickingEnd=!!range.start&&!range.end;
 let label=pickingEnd?'اختر النهاية':'اختر البداية';
 if(range.start&&range.end)label='لتغيير التواريخ اختر بداية جديدة';
 function select(date){
  if(pickingEnd&&date>=range.start)setRange({...range,end:date});
  else setRange({start:date,end:null});
 }
 return <View style={s.card}>
  <Txt weight="bold" style={s.heading}>اختر تواريخ السفر</Txt>
  <Txt>البداية · {fullDate(range.start)||'لم تحدد بعد'}</Txt>
  <Txt>النهاية · {fullDate(range.end)||'لم تحدد بعد'}</Txt>
  <DatePicker label={label} value={range.end||range.start||''}
   range={range} min={localToday()} onChange={select}/>
  <Txt>تجربة اصطناعية مجانية. سنعرض المقارنة أولًا دون تغيير رحلتك أو إجراء حجز.</Txt>
 </View>;
}
export default function DateConversion({source,model,onClose,onSaved,onBack}){
 const [ended,setEnded]=useState(false);
 const [range,setRange]=useState(model.dateChoice);
 const [result,setResult]=useState(null);
 const [error,setError]=useState(false);
 const [busy,setBusy]=useState(false);
 const token=useRef(null),running=useRef(false);
 async function perform(action){
  if(running.current)return;
  running.current=true;setBusy(true);setError(false);
  try{
   const next=await action();
   if(next.status==='period_ended'){
    change();
    setRange({start:null,end:null});
    setEnded(true);
    return;
   }
   if(next.status==='saved'&&next.trip.id===model.id&&next.trip.revision===model.revision+1){
    onSaved(model.id,model.destination||'رحلتي',true,next.trip.revision);
    return;
   }
   if(next.status!=='compared')throw new Error('Comparison unavailable');
   setResult(next);
  }catch{setError(true)}
  finally{running.current=false;setBusy(false)}
 }
 function change(){
  token.current=null;setResult(null);setError(false);
 }
 const canRead=error&&!!token.current;
 function selectRange(value){
  if(running.current||canRead)return;
  setEnded(false);
  setRange(value);
 }
 if(canRead&&result)return <View style={s.stack}>
  <Txt weight="bold" style={s.heading}>نتيجة الحفظ غير مؤكدة</Txt>
  <Txt>قد تكون التواريخ حُفظت بالفعل. تحقّق من الرحلة دون إعادة إرسال الاعتماد.</Txt>
  <Button title="استرجع نتيجة التواريخ" disabled={busy} onPress={()=>perform(()=>resumeDates(source,token.current))}/>
  <Button variant="quiet" title="العودة إلى رحلاتي" disabled={busy} onPress={onBack}/>
 </View>;
 return <View style={s.stack}>
  {ended&&<Txt accessibilityLiveRegion="polite" style={s.error}>انتهت فترة السفر المختارة. مسودتك محفوظة. اختر تواريخ جديدة للمقارنة.</Txt>}
  {result?<Comparison result={result}/>:<Selection range={range} setRange={selectRange}/>}
  {busy&&<Txt accessibilityLiveRegion="polite">جارٍ التحقق من الرحلة…</Txt>}
  {error&&<Txt style={s.error}>{canRead?'تعذر التحقق من النتيجة. استرجعها دون إعادة الإرسال.':'تعذّر إعداد المقارنة. راجع التواريخ والمواعيد الثابتة.'}</Txt>}
  {canRead&&<Button title="استرجع نتيجة التواريخ" disabled={busy} onPress={()=>perform(()=>resumeDates(source,token.current))}/>}
  {!result&&!canRead&&<Button title="قارن بالتواريخ الجديدة" disabled={busy||!range.start||!range.end}
   onPress={()=>perform(()=>compareDates(source,model,range,value=>{token.current=value}))}/>}
  {result?.allowed&&!error&&<>
   <Txt>سيُحفظ البرنامج المقترح في الرحلة نفسها كمسودة دون حجز.</Txt>
   <Button title="اعتمد التواريخ واحفظ المسودة" disabled={busy} onPress={()=>perform(()=>acceptDates(source,token.current))}/>
  </>}
  {(result||canRead)&&<Button variant="outline" title="غيّر التواريخ" disabled={busy} onPress={change}/>}
  <Button variant="quiet" title={canRead?'العودة إلى رحلاتي':'الاحتفاظ بالمسودة الحالية'} disabled={busy} onPress={canRead?onBack:onClose}/>
 </View>;
}
const s=StyleSheet.create({
 stack:{gap:14},card:{backgroundColor:c.surface,padding:12,gap:8,borderRadius:radius.card},
 heading:{fontSize:size.xl,color:c.primary},day:{borderTopWidth:1,borderColor:c.border,paddingTop:8,gap:5},error:{color:c.dangerFg}
});
