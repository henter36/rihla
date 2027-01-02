import React,{useState} from 'react';
import {View,Pressable,StyleSheet,TextInput} from 'react-native';
import {Txt,Button} from './components';
const {minutes}=require('./format.cjs');
const {estimate,routeRows,compareLeg,demoRoute}=require('./day-route-map.cjs');
const {modeLabel}=require('./traveler-answer.cjs');
const {copy}=require('./answer-copy.cjs');
const simulation=process.env.EXPO_PUBLIC_RIHLA_ROUTE_DEMO==='1'&&process.env.EXPO_PUBLIC_RIHLA_APP_MODE==='traveler-general';
const label=value=>copy(value||'').text;
function caption(row){
 if(!row.leg)return label(row.title);
 return row.from&&row.to?'من '+label(row.from)+' إلى '+label(row.to):label(row.title)||'انتقال';
}
function clockRange(row){
 if(row.start&&row.end)return 'من '+row.start+' إلى '+row.end;
 if(row.end)return 'حتى '+row.end;
 return row.start||'وقت غير محدد';
}
function Choice({option,selected,onSelect}){
 const {mode,duration,meters,excess,available}=option;
 const blocked=!available||excess!==0;
 const detail=meters===null?'المسافة غير متاحة':meters+' م';
 return <Pressable accessibilityRole="button" accessibilityLabel={'معاينة '+modeLabel(mode)}
  accessibilityState={{disabled:blocked,selected}} disabled={blocked} onPress={onSelect}
  style={[s.choice,selected&&s.selected]}>
  <Txt weight="bold">{modeLabel(mode)}{selected?' · قيد المعاينة':''}</Txt>
  {!available?<Txt>المسار غير متاح</Txt>:<>
   <Txt>{duration} دقيقة · {detail}</Txt>
   {excess===null&&<Txt>توقيت المقطع غير محسوم</Txt>}
   {excess>0&&<Txt style={s.warning}>يتجاوز الوقت المتاح بـ {excess} دقيقة</Txt>}
  </>}
 </Pressable>;
}
function Comparison({row}){
 const [mode,setMode]=useState(null);
 const options=compareLeg(row,simulation?demoRoute:null);
 const preview=options.find(o=>o.mode===mode);
 if(!options.length)return <Txt>لا تتوفر بدائل لهذا المقطع</Txt>;
 return <View style={s.options} testID="route-comparison">
  <Txt weight="bold">مقارنة تجريبية · أوقات ومسافات اصطناعية</Txt>
  <Txt>معاينة فقط، لا تضمن الوصول ولا تغيّر الجدول.</Txt>
  {options.map(option=><Choice key={option.mode} option={option} selected={mode===option.mode} onSelect={()=>setMode(option.mode)}/>)}
  {preview&&<Txt weight="bold">الوصول في المحاكاة · {preview.arrival}</Txt>}
  {mode&&<Button variant="quiet" title="إلغاء المعاينة" onPress={()=>setMode(null)}/>}
 </View>;
}
const errors={
 invalid:'أدخل عددًا صحيحًا من الدقائق أكبر من صفر.',
 unknown:'توقيت الانتقال غير واضح. تعذّر حساب الوصول.',
 overnight:'يمتد التقدير إلى يوم آخر. تحقّق من تاريخ الوصول.'
};
function Margin({value,label}){
 if(value===null)return <Txt>{label} غير محدد</Txt>;
 if(value===0)return <Txt>{label} · لا وقت إضافي</Txt>;
 return value<0?<Txt style={s.warning}>بعد {label} بـ {minutes(-value,true)}</Txt>
  :<Txt>قبل {label} بـ {minutes(value,true)}</Txt>;
}
function Estimate({row}){
 const [raw,setRaw]=useState('');
 const result=estimate(row,raw);
 return <View style={s.options}>
  <Txt weight="bold">كم تتوقع أن يستغرق الانتقال؟</Txt>
  <TextInput style={s.field} keyboardType="number-pad" accessibilityLabel="مدة الانتقال بالدقائق"
   value={raw} onChangeText={setRaw} placeholder="عدد الدقائق"/>
  <View accessibilityLiveRegion="polite" testID="arrival-estimate">
   {result?.error&&<Txt style={s.warning}>{errors[result.error]}</Txt>}
   {result?.arrival&&<>
    <Txt weight="bold">الوصول حسب تقديرك · {result.arrival}</Txt>
    {(!row.next||row.next!==row.end)&&<Margin value={result.legMargin} label="نهاية الانتقال"/>}
    <Margin value={result.nextMargin} label="بدء المحطة التالية"/>
   </>}
  </View>
  <Txt>تقدير بالوقت المحلي لا يغيّر جدولك.</Txt>
 </View>;
}
function LegDetails({row}){
 return <>
  <Estimate row={row}/>
  {simulation&&<Comparison row={row}/>}
 </>;
}
export default function DayRouteMap({day}){
 const [open,setOpen]=useState(false),[active,setActive]=useState(null);
 if(!day.schedule.length)return null;
 const rows=routeRows(day);
 return <View>
  <Button variant="outline" title={open?'إغلاق مخطط اليوم':'مخطط اليوم والتنقل'} onPress={()=>setOpen(!open)}/>
  {open&&<View style={s.panel} testID="day-route-map">
   <Txt weight="bold">ترتيب المحطات · مخطط غير جغرافي</Txt>
   {!rows.some(r=>r.leg)&&<Txt>لم ترد مقاطع تنقّل في هذا اليوم</Txt>}
   {rows.map((r,i)=><View key={r.id} style={s.row}>
    <View style={s.track}>
     <View style={[s.dot,r.leg&&s.transfer]}><Txt style={s.number}>{i+1}</Txt></View>
     {i<rows.length-1&&<View style={s.line}/>}
    </View>
    <View style={s.content}>
     <Txt weight="bold">{caption(r)}</Txt>
     <Txt>{clockRange(r)}{r.leg?' · '+modeLabel(r.mode):''}</Txt>
     {r.leg&&<Button variant="quiet" title={(active===r.id?'إخفاء تفاصيل المقطع ':'تفاصيل المقطع ')+(i+1)}
      onPress={()=>setActive(active===r.id?null:r.id)}/>}
     {r.leg&&active===r.id&&<LegDetails key={JSON.stringify(r)} row={r}/>}
    </View>
   </View>)}
  </View>}
 </View>;
}
const s=StyleSheet.create({
 panel:{backgroundColor:'#F2F7F5',padding:12,borderRadius:16,gap:10},
 row:{flexDirection:'row',gap:10},track:{alignItems:'center',width:28},
 line:{width:2,flex:1,backgroundColor:'#76A79F',marginBottom:-10},
 dot:{width:28,height:28,borderRadius:14,alignItems:'center',justifyContent:'center',backgroundColor:'#105750'},
 transfer:{backgroundColor:'#79511C'},number:{color:'white'},content:{flex:1,minWidth:0,gap:4,paddingBottom:8},
 field:{backgroundColor:'white',color:'#153e39',borderWidth:1,borderColor:'#76A79F',borderRadius:10,minHeight:46,padding:10,fontSize:17,textAlign:'right'},
 options:{gap:8},choice:{backgroundColor:'white',borderRadius:12,borderWidth:1,borderColor:'#CBDDD7',padding:10},
 selected:{backgroundColor:'#D5EFE7',borderColor:'#105750'},warning:{color:'#912F1E'}
});
