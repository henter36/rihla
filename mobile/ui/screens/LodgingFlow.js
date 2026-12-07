// المبيت المتعدد — #308. Enter the stays, review only the affected days, then approve.
// A lodging plan is the traveler's own plan, never a booking (server: providerMutation false).
import React,{useState} from 'react';
import {Pressable,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import {Banner,Button,Card,SectionHeader,Txt} from '../components';
import {StopSearch} from '../PlaceSearch';
const lm=require('../lodging-model.cjs');
const {color:c,space,size}=require('../tokens.cjs');

function Stay({view,stay,index,locality,search,onChange,onPick,onSplit,onMerge}){
 const [finding,setFinding]=useState(false);
 const set=(k,v)=>onChange(index,k,v);
 return <Card style={s.stay}>
  <View style={s.row}><Txt weight="bold" style={{flex:1}}>{view.title}</Txt><Txt style={s.muted}>{view.nights}</Txt></View>
  <Txt style={s.muted}>{view.range}</Txt>
  {view.fromMail&&<Txt style={{color:c.primary,fontSize:size.sm}}>{view.fromMail}</Txt>}
  <TextInput accessibilityLabel={`اسم مكان المبيت، ${view.title}`} placeholder="اسم الفندق أو السكن" placeholderTextColor={c.muted} value={stay.name} onChangeText={v=>set('name',v)} style={s.input}/>
  {!finding&&<Button variant="outline" title="ابحث عن المكان" accessibilityHint="يبحث بالاسم والمدينة ويملأ الاسم من النتيجة التي تختارها" onPress={()=>setFinding(true)}/>}
  {finding&&<StopSearch label={stay.name} locality={locality} search={search} onPick={(_,name)=>{onPick(index,name);setFinding(false)}}/>}
  <View style={s.row}>
   <View style={s.time}><Txt style={s.caption}>الدخول (اختياري)</Txt><TextInput accessibilityLabel={`وقت الدخول، ${view.title} (اختياري)`} placeholder="15:00" placeholderTextColor={c.muted} value={stay.checkInTime} onChangeText={v=>set('checkInTime',v)} style={s.input} keyboardType="numbers-and-punctuation"/></View>
   <View style={s.time}><Txt style={s.caption}>الخروج (اختياري)</Txt><TextInput accessibilityLabel={`وقت الخروج، ${view.title} (اختياري)`} placeholder="11:00" placeholderTextColor={c.muted} value={stay.checkOutTime} onChangeText={v=>set('checkOutTime',v)} style={s.input} keyboardType="numbers-and-punctuation"/></View>
  </View>
  <Txt style={s.caption}>الوقتان اختياريان؛ يُحجز لكل منهما ربع ساعة في البرنامج.</Txt>
  {view.splits.length>0&&<>
   <Txt style={s.muted}>غيّر السكن ابتداءً من ليلة:</Txt>
   <View style={s.chips}>{view.splits.map(d=><Pressable key={d.date} accessibilityRole="button" accessibilityLabel={`انتقل إلى سكن آخر ليلة ${d.label}`} onPress={()=>onSplit(index,d.date)} style={s.chip}><Txt style={{color:c.primary}}>{d.label}</Txt></Pressable>)}</View>
  </>}
  {view.canMerge&&<Button variant="quiet" title="ادمجها مع الإقامة التالية" onPress={()=>onMerge(index)}/>}
 </Card>;
}

function Review({view,busy,onAccept,onBack}){
 return <>
  <SectionHeader title="أثر المبيت على البرنامج"/>
  {view.unchanged&&<Banner tone="info" text={view.message}/>}
  {view.days.map(d=><Card key={d.id} style={{gap:4}}>
   <Txt weight="semibold">{d.date}</Txt>
   <Txt style={s.muted}>قبل: {d.before}</Txt>
   <Txt>بعد: {d.after}</Txt>
   {d.slots.map(x=><Txt key={x} style={s.caption}>• {x}</Txt>)}
  </Card>)}
  {view.issues.map(i=><Banner key={i.id} tone="danger" text={i.text}/>)}
  {!view.unchanged&&<Txt style={s.muted}>{view.note}</Txt>}
  <View style={s.row}>
   <Button flex title={busy?'جارٍ الحفظ…':'اعتمد'} disabled={busy||!view.canAccept} onPress={onAccept}/>
   <Button flex variant="quiet" title="عدّل المبيت" onPress={onBack}/>
  </View>
 </>;
}

export default function LodgingFlow({model,locality,mailLodgings,api,onDone,onCancel}){
 const [stays,setStays]=useState(()=>lm.initialStays(model,mailLodgings));
 const [preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const form=lm.formView(model,stays);
 const edit=next=>{setStays(next);setPreview(null);setError('')};
 const review=()=>{
  const r=lm.check(model,stays);
  if(r.error){setError(r.error);return}
  setBusy(true);setError('');
  api.preview(r.body).then(setPreview).catch(e=>setError(lm.lodgingError(e))).finally(()=>setBusy(false));
 };
 const accept=()=>{
  const body=lm.acceptBody(model,preview);
  if(!body){setError('أعد مراجعة الأثر قبل الاعتماد.');setPreview(null);return}
  setBusy(true);setError('');
  api.accept(body).then(()=>onDone('حُفظ المبيت. الانتقالات من أماكن المبيت لم تُراجع بعد.')).catch(e=>{setError(lm.lodgingError(e));setPreview(null);setBusy(false)});
 };
 return <ScrollView contentContainerStyle={s.body}>
  <View style={{gap:4}}>
   <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى البرنامج" onPress={onCancel} style={s.back}><Txt style={{color:c.primary}}>→ البرنامج</Txt></Pressable>
   <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>أين تبيت؟</Txt>
   <Txt style={s.muted}>{form.total} في هذه الرحلة. يبدأ كل يوم وينتهي من مكان مبيته.</Txt>
  </View>
  {error!==''&&<Banner tone="danger" text={error}/>}
  {preview?<Review view={lm.previewView(preview)} busy={busy} onAccept={accept} onBack={()=>setPreview(null)}/>:<>
   {form.stays.map((v,i)=><Stay key={v.id} view={v} stay={stays[i]} index={i} locality={locality} search={api.search}
     onChange={(idx,k,val)=>edit(lm.setField(stays,idx,k,val))} onPick={(idx,name)=>edit(lm.pickPlace(stays,idx,name))} onSplit={(idx,d)=>edit(lm.split(stays,idx,d))} onMerge={idx=>edit(lm.merge(stays,idx))}/>)}
   <Txt style={s.caption}>خطة المبيت لا تحجز شيئًا ولا تغيّر حجزك لدى الفندق.</Txt>
   <View style={s.row}>
    <Button flex title={busy?'جارٍ الحساب…':'راجع أثر المبيت'} disabled={busy} onPress={review}/>
    <Button flex variant="quiet" title="إلغاء" onPress={onCancel}/>
   </View>
  </>}
 </ScrollView>;
}
const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.md,paddingBottom:120},
 back:{minHeight:44,justifyContent:'center',alignSelf:'flex-end'},
 stay:{gap:8},
 row:{flexDirection:'row-reverse',alignItems:'center',gap:8},
 time:{flex:1,minWidth:0,gap:4},
 chips:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},
 chip:{minHeight:44,paddingHorizontal:14,justifyContent:'center',borderRadius:12,borderWidth:1,borderColor:c.primary},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
 input:{minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
});
