// «أضف موعدًا ثابتًا» على رحلة محفوظة — #309 (part 2). Preview first, then explicit «اعتمد».
// Recorded as the traveler's own appointment; nothing is booked or sent to any provider.
import React,{useState} from 'react';
import {Pressable,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import {Banner,Button,Card,Txt} from '../components';
import {Radio} from '../PlaceSearch';
const fm=require('../fixed-model.cjs');
const {color:c,space,size}=require('../tokens.cjs');

function Input({label,value,onChange,placeholder}){
 return <View style={{gap:4}}>
  <Txt weight="semibold">{label}</Txt>
  <TextInput accessibilityLabel={label} placeholder={placeholder} placeholderTextColor={c.muted} value={value} onChangeText={onChange} style={s.input}/>
 </View>;
}

function Review({view,busy,onAccept,onLink,onBack}){
 return <Card style={s.gap}>
  <Txt>{view.text}</Txt>
  {view.candidates?.map(k=><Button key={k.activityId} variant="outline" title={k.text} disabled={busy||!k.selectable} onPress={()=>onLink(k.activityId)}/>)}
  {view.issues?.map(i=><Banner key={i.key} tone="danger" text={i.text}/>)}
  {view.note&&<Txt style={s.caption}>{view.note}</Txt>}
  <View style={s.row}>
   {view.state==='ready'&&<Button flex title={busy?'جارٍ الحفظ…':'اعتمد'} disabled={busy||!view.canAccept} onPress={onAccept}/>}
   <Button flex variant="quiet" title="عدّل الموعد" onPress={onBack}/>
  </View>
 </Card>;
}

export default function FixedOnTrip({model,dayId,api,onDone,onCancel}){
 const [form,setForm]=useState(()=>fm.savedForm(dayId));
 const [booking,setBooking]=useState(false);
 const [preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const set=(k,v)=>{setForm(x=>({...x,[k]:v}));setPreview(null);setError('')};
 const run=linkActivityId=>{
  const r=fm.savedRequest(model,form,linkActivityId);
  if(r.error){setError(r.error);return}
  setBusy(true);setError('');
  api.preview(r.body).then(setPreview).catch(e=>setError(fm.savedError(e))).finally(()=>setBusy(false));
 };
 const accept=()=>{
  const body=fm.savedAccept(model,preview);
  if(!body){setPreview(null);setError('راجع الموعد من جديد قبل الاعتماد.');return}
  setBusy(true);setError('');
  api.accept(body).then(()=>onDone('أُضيف الموعد الثابت. الانتقالات حوله لم تُراجع بعد.')).catch(e=>{setError(fm.savedError(e));setPreview(null);setBusy(false)});
 };
 return <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
  <View style={{gap:4}}>
   <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى البرنامج" onPress={onCancel} style={s.back}><Txt style={{color:c.primary}}>→ البرنامج</Txt></Pressable>
   <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>موعد ثابت</Txt>
   <Txt style={s.muted}>حجز أو موعد لا يتغير. يوضع في وقته، ولا يحرّكه رِحلة بعد ذلك.</Txt>
  </View>
  {error!==''&&<Banner tone="danger" text={error}/>}
  {preview?<Review view={fm.savedPreviewView(model,preview)} busy={busy} onAccept={accept} onLink={run} onBack={()=>setPreview(null)}/>:<>
   <Input label="اسم الموعد" value={form.title} onChange={v=>set('title',v)} placeholder="مثال: عشاء في مطعم ميكلا"/>
   <Input label="المكان" value={form.place} onChange={v=>set('place',v)} placeholder="اسم المكان أو العنوان العام"/>
   <Txt weight="semibold">اليوم</Txt>
   <Radio label="يوم الموعد" options={fm.savedDayOptions(model)} value={form.dayId} onChange={v=>set('dayId',v)}/>
   <Input label="الوقت" value={form.start} onChange={v=>set('start',v)} placeholder="19:30"/>
   <Txt weight="semibold">المدة</Txt>
   <Radio label="مدة الموعد" options={fm.DURATIONS} value={form.duration} onChange={v=>set('duration',v)}/>
   {booking?<Card style={s.gap}>
    <Txt style={s.caption}>إن كان حجزًا، اكتب الجهة ورقمه كما في التأكيد؛ يفيد في مطابقة التأكيد إن وصل بريدك لاحقًا.</Txt>
    <Input label="جهة الحجز" value={form.provider} onChange={v=>set('provider',v)} placeholder="مثال: OpenTable"/>
    <Input label="رقم الحجز" value={form.reference} onChange={v=>set('reference',v)} placeholder="كما في رسالة التأكيد"/>
   </Card>:<Button variant="quiet" title="عندي رقم حجز (اختياري)" onPress={()=>setBooking(true)}/>}
   <View style={s.row}>
    <Button flex title={busy?'جارٍ الحساب…':'راجع أثره على اليوم'} disabled={busy} onPress={()=>run(null)}/>
    <Button flex variant="quiet" title="إلغاء" onPress={onCancel}/>
   </View>
  </>}
 </ScrollView>;
}
const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.md,paddingBottom:120},
 back:{minHeight:44,justifyContent:'center',alignSelf:'flex-end'},
 gap:{gap:8},row:{flexDirection:'row-reverse',alignItems:'center',gap:8},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
 input:{minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
});
