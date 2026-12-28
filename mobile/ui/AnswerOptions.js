import React from 'react';
import {View} from 'react-native';
import {Button,Txt} from './components';
const {exclusions,roomDifference}=require('./answer-price-copy.cjs');
const {estimate,subtotal,ambiguous}=require('./answer-options.cjs');
const {copy}=require('./answer-copy.cjs');
const {explain}=require('./traveler-answer.cjs');
const {color:c}=require('./tokens.cjs');
const box={gap:6,padding:12,borderRadius:12,backgroundColor:c.warnBg};
export function Costs({summary,view}){
 if(summary?.scope!=='selected_listed_items_only')return <Txt>التكلفة الإجمالية غير محسومة. راجع الأسعار المتاحة لكل خيار.</Txt>;
 const excluded=exclusions(summary,view);
 if(ambiguous(summary,view))return <View style={box}>
  <Txt>لم نجمع الأسعار لأن سعر السفر قد يشمل أكثر من اتجاه. راجع سعر كل خيار.</Txt>
  <Txt>{subtotal(summary)}</Txt>
 </View>;
 return <View style={box}>
  <Txt weight="bold">{summary.totals.length?'تقدير جزئي للبنود المختارة':'التكلفة الإجمالية غير محسومة'}</Txt>
  {!!excluded&&<Txt weight="bold">{excluded}</Txt>}
  {summary.totals.map(row=><Txt key={row.currency} dir="ltr" weight="bold">{row.amount+' '+row.currency}</Txt>)}
  <Txt>{subtotal(summary)}</Txt>
 </View>;
}
export function Option({group,option,controls,kind}){
 const {view,pending,notice,busy,preview,approve,cancel,saved}=controls;
 if(view.costSummary?.scope!=='selected_listed_items_only'||!Object.hasOwn(group,'selectedOptionId'))return null;
 const quote=estimate(view.costSummary,option.id);
 const selected=group.selectedOptionId===option.id;
 const shown=pending?.command.optionId===option.id;
 const label=copy(option.name||option.carrier||option.serviceNumber||'').text||'البديل';
 return <>
  {!!quote&&<Txt>{quote}</Txt>}
  {selected&&<Txt weight="bold" style={{color:c.primary}}>الخيار الحالي</Txt>}
  {saved&&!selected&&!pending&&<Button variant="outline" title={'راجع اختيار '+label} disabled={busy}
   onPress={()=>preview(kind,group.id,option.id)}/>}
  {notice!=null&&notice.id===option.id&&<Txt>{notice.text}</Txt>}
  {shown&&<View style={box}>
   <Txt weight="bold">بعد الاختيار · لا يتم حجز أو تغيير أوقات الجدول</Txt>
   {kind==='select_lodging'&&<Txt weight="bold">{roomDifference(pending.result.costSummary,group.selectedOptionId,option.id)}</Txt>}
   <Costs view={view} summary={pending.result.costSummary}/>
   {pending.result.review.unresolved.map((issue,i)=><Txt key={i}>{copy(explain(view,issue)).text}</Txt>)}
   <Button title="اعتمد الاختيار" disabled={busy} onPress={approve}/>
   <Button title="إلغاء الاختيار" variant="quiet" disabled={busy} onPress={cancel}/>
  </View>}
 </>;
}
