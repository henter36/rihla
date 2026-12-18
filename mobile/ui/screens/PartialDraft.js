import React,{useEffect,useRef,useState} from 'react';
import {Pressable,StyleSheet,View} from 'react-native';
import {Banner,Button,Card,Txt} from '../components';
const {color:c,radius,touch}=require('../tokens.cjs');
const {display,savedId}=require('../partial-display.cjs');
const {saveBody}=require('../reference-plan-view.cjs');

const {dayDate:label,minutes}=require('../format.cjs');
function Visit({row,day}){
 if(row.held)return <Banner tone="danger" text={row.title+' أخفينا تفاصيل الموعد والانتقالات المرتبطة به حتى تراجعه.'}/>;
 const conflict=row.leg?.status==='conflict';
 return <>
  {row.leg&&<Txt style={[s.leg,conflict&&s.danger]}>{row.leg.text}</Txt>}
  <Card style={[s.card,row.fixed&&s.fixed,conflict&&s.conflict]}>
   <Txt weight="bold">{row.time} · {row.title}</Txt>
   <Txt>{row.fixed?'موعدك المحفوظ · لا يُنقل':'زيارة مقترحة'} · {minutes(row.duration)}</Txt>
   {row.fixed&&<Txt>{day.date} · {day.zone}</Txt>}
   {row.renamed&&<Txt>عرضنا اسم الموعد كما في سجلك.</Txt>}
   {conflict&&<Txt weight="bold" style={s.danger}>تعارض مع وقت البداية</Txt>}
  </Card>
 </>;
}
function Calendar({days}){
 const [index,setIndex]=useState(0);
 const day=days[index];
 return <>
  <View role="tablist" style={s.tabs}>
   {days.map((d,i)=><Pressable key={d.date} role="tab" aria-selected={index===i}
    accessibilityState={{selected:index===i}} onPress={()=>setIndex(i)} style={[s.tab,index===i&&s.active]}>
    <Txt weight="semibold" style={index===i&&s.selected}>{label(d.date)}</Txt>
    {d.flag&&<Txt style={index===i&&s.selected}>{d.flag}</Txt>}
   </Pressable>)}
  </View>
  <View role="tabpanel" style={s.stack}>
   <Txt weight="bold">{label(day.date)} {day.zone&&'· '+day.zone}</Txt>
   {!day.zone&&<Banner text="لم يُعدّ برنامج لهذا اليوم بعد. لا نعدّه وقتًا حرًا."/>}
   {day.cards.map((row,i)=><Visit key={day.date+'-'+i} row={row} day={day}/>)}
  </View>
 </>;
}
function Save({view,busy,onSave}){
 const [accepted,setAccepted]=useState(false);
 if(view.saved)return <Button disabled title="المسودة محفوظة"/>;
 if(!view.allowed)return <Banner text={view.held?'راجع سجل الموعد قبل الحفظ.':'تحتاج المسودة إلى مراجعة قبل الحفظ.'}/>;
 return <>
  <Pressable accessibilityRole="checkbox" aria-checked={accepted} accessibilityState={{checked:accepted}}
   disabled={busy} style={s.check} onPress={()=>setAccepted(v=>!v)}>
   <Txt>{accepted?'☑':'☐'} أوافق على حفظ الأنشطة المقترحة كمسودة فقط.</Txt>
  </Pressable>
  <Button disabled={busy||!accepted} title={busy?'جارٍ الحفظ…':'احفظ كمسودة في «رحلاتي»'} onPress={onSave}/>
 </>;
}
// Injected read capability only. No endpoint, local cache or model fallback.
export default function PartialDraft({read,requestId,tripId,revision,approve,onSaved,onBack}){
 const [view,setView]=useState(null),[attempt,setAttempt]=useState(0);
 const [busy,setBusy]=useState(false),lock=useRef(false);
 useEffect(()=>{
  let live=true;
  setView(null);
  const context={requestId,tripId,revision};
  Promise.resolve().then(()=>read(context)).then(p=>{
   const result=display(p,{...context,recover:attempt>0});
   if(live)setView(result);
  }).catch(()=>{if(live)setView(false)});
  return ()=>{live=false};
 },[read,requestId,tripId,revision,attempt]);
 const danger=view&&(view.held||view.days.some(d=>d.status==='conflict'));
 const save=async()=>{
  if(lock.current||!view.allowed)return;
  lock.current=true;setBusy(true);
  try{
   const receipt=await approve(requestId,saveBody(revision,true));
   onSaved(savedId(receipt,{tripId,revision}));
  }catch{
   setView(false);lock.current=false;setBusy(false);
  }
 };
 return <View style={s.stack}>
  {!requestId&&<Txt accessibilityRole="header" aria-level={1} weight="bold">مسودة الرحلة</Txt>}
  <Button variant="quiet" disabled={busy} title="رجوع إلى رحلاتي" onPress={onBack}/>
  {view===null&&<Txt>جارٍ التحقق من المسودة…</Txt>}
  {view===false&&<>
   <Banner tone="danger" text="تعذّر التحقق من حالة المسودة. راجع رحلاتي أو أعد القراءة دون بحث جديد."/>
   <Button variant="outline" title="أعد القراءة" onPress={()=>{setView(null);setAttempt(n=>n+1)}}/>
  </>}
  {view&&<>
   <Banner tone={danger?'danger':'warn'} text="مسودة مشروطة، غير جاهزة للتنفيذ. لم نتحقق من التوفر ولم نؤكد أي حجز."/>
   {view.missing&&<Txt>بعض أيام الرحلة ما زالت بلا برنامج.</Txt>}
   {danger&&<Txt style={s.danger}>{view.held?'راجع الموعد المحمي في سجلك.':'يوجد تعارض في أوقات الوصول. راجع اليوم المحدد.'}</Txt>}
   <Calendar days={view.days}/>
   <Txt weight="semibold">الإجمالي غير متاح</Txt>
   <Txt>حفظ المسودة لا يعتمدها للتنفيذ ولا يُجري حجزًا.</Txt>
   {approve&&requestId?<Save view={view} busy={busy} onSave={save}/>:view.saved&&<Button disabled title="المسودة محفوظة"/>}
  </>}
 </View>;
}
const s=StyleSheet.create({
 stack:{gap:10},tabs:{flexDirection:'row-reverse',flexWrap:'wrap',gap:6},
 tab:{minHeight:touch.min,minWidth:touch.min,flexBasis:120,flexGrow:1,padding:8,
  alignItems:'center',justifyContent:'center',backgroundColor:c.primarySoft,borderRadius:radius.control},
 active:{backgroundColor:c.primary},selected:{color:c.onHeader},
 check:{minHeight:touch.min,justifyContent:'center'},card:{gap:4},
 fixed:{backgroundColor:c.primarySoft,borderColor:c.primary,borderWidth:1},
 conflict:{backgroundColor:c.dangerBg,borderColor:c.dangerFg,borderWidth:1},
 leg:{color:c.muted,paddingHorizontal:10},danger:{color:c.dangerFg},
});
