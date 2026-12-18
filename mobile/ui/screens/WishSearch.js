import React,{useRef,useState} from 'react';
import {ScrollView,StyleSheet,TextInput,View} from 'react-native';
import {Banner,Button,Card,Txt} from '../components';
const {color:c,font,size}=require('../tokens.cjs');
const {saveChoice}=require('../wish-search.cjs');
const {latestGate}=require('../wishlist-model.cjs');

function Result({row,matching,save,busy}){
 return <Card style={s.card}>
  <Txt weight="semibold">{row.name}</Txt>
  <Txt style={s.detail}>{row.address}</Txt>
  {row.duplicate?<Txt style={s.present} weight="semibold">في رغباتك</Txt>:
   <Button disabled={busy} title={matching?'اعتمد هذا المكان':'أضف للرغبات'} accessibilityHint={row.name} onPress={()=>save(row.resultId)}/>}
 </Card>;
}

export default function WishSearch({source,lookup,onDone,onClose}){
 const {tripId,baseRevision,item}=lookup;
 const [query,setQuery]=useState(item?.title??lookup.initialQuery??'');
 const [rows,setRows]=useState(null);
 const [busy,setBusy]=useState('');
 const [error,setError]=useState('');
 const gate=useRef(null);
 gate.current??=latestGate();
 const saving=useRef(false);
 const readAgain=useRef(null);
 React.useLayoutEffect(()=>{
  const pending=gate.current;
  return ()=>pending.cancel();
 },[]);
 const change=value=>{
  gate.current.cancel();
  setQuery(value);setRows(null);setBusy('');setError('');
 };
 const search=async()=>{
  if(!query.trim()||busy||readAgain.current)return;
  const current=gate.current.start();
  setBusy('search');setRows(null);setError('');
  try{
   const results=await source.wishSearch.search({tripId,baseRevision,query:query.trim()});
   if(current())setRows(results);
  }catch{
   if(current())setError('تعذّر البحث. أعد فتح القائمة ثم حاول مجددًا.');
  }finally{
   if(current())setBusy('');
  }
 };
 const save=async resultId=>{
  if(saving.current)return;
  saving.current=true;
  const current=gate.current.start();
  setBusy('save');setRows(null);setError('');
  try{
   const list=await (readAgain.current?.() ?? saveChoice(
    {source,tripId,baseRevision,itemId:item?.id,resultId},
    read=>{if(current())readAgain.current=read},
   ));
   if(current())onDone(list);
  }catch{
   if(current()){
    setBusy('');saving.current=false;
    setError(readAgain.current?'وصل إيصال الحفظ وتعذّر تحديث القائمة. أعد قراءة القائمة دون تكرار الحفظ.':'لم نتأكد من الحفظ. ارجع إلى الرحلة وأعد فتحها للتحقق من القائمة.');
   }
  }
 };
 return <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
  <Button title="→ قائمة الرغبات" variant="quiet" disabled={busy==='save'} onPress={onClose}/>
  <Txt weight="bold" style={s.title} accessibilityRole="header" aria-level={1}>{item?'حدّد المكان':'أضف مكانًا لرغباتك'}</Txt>
  {item&&<Banner text="اختر المكان المقصود للبحث عن موعد. سنحتفظ بالمدة والملاحظة."/>}
  {readAgain.current?<Button title="أعد قراءة القائمة" disabled={!!busy} onPress={()=>save()}/>:<>
  {source.wishSearch.sendsToProvider===true&&<Txt style={s.detail}>عند البحث نرسل كلمات البحث إلى مزوّد الأماكن.</Txt>}
  <TextInput style={s.input} value={query} editable={busy!=='save'} accessibilityLabel="ابحث عن مكان"
   placeholder="اسم المكان أو نوعه" placeholderTextColor={c.muted} onChangeText={change} returnKeyType="search" onSubmitEditing={search}/>
  <Button title="ابحث" disabled={!!busy||!query.trim()} onPress={search}/>
  </>}
  <View accessibilityLiveRegion="polite">
   {!!busy&&<Txt>{busy==='save'?'جارٍ تحديث القائمة…':'جارٍ البحث…'}</Txt>}
   {!!error&&<Banner tone="danger" text={error}/>}
   {rows?.length===0&&<Banner text="لم نجد نتائج. جرّب اسمًا آخر أو اكتب اسم الحي."/>}
  </View>
  {rows?.map(row=><Result key={row.resultId} row={row} matching={!!item} save={save} busy={!!busy}/>)}
 </ScrollView>;
}
const s=StyleSheet.create({
 body:{padding:16,gap:12,width:'100%',maxWidth:560,alignSelf:'center'},
 title:{fontSize:size.xl,color:c.header},
 input:{fontFamily:font.regular,fontSize:size.md,color:c.text,textAlign:'right',backgroundColor:c.surface,padding:12,borderRadius:10,borderWidth:1,borderColor:c.border},
 card:{gap:8},detail:{color:c.muted},present:{color:c.successFg,backgroundColor:c.successBg,padding:10,borderRadius:8},
});
