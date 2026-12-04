import React,{useEffect,useRef,useState} from 'react';
import {ActivityIndicator,Linking,Text,View} from 'react-native';
const {placeQuery,candidates,selectPlace,createPlaceSearchGate,id}=require('./place-selection.cjs');
const searchOne=createPlaceSearchGate();
export default function PlacePicker({label,request,fixture,disabled,placeId,confirmed,onChange,controls}){
 const {Btn,Field,Warning}=controls;
 const [name,setName]=useState(label),[locality,setLocality]=useState(fixture?'مدينة الاختبار الاصطناعية':''),[manual,setManual]=useState(false),[results,setResults]=useState(null),[selected,setSelected]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const alive=useRef(true),pending=useRef(false),epoch=useRef(0);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;epoch.current++}},[]);
 function reset(){epoch.current++;setResults(null);setSelected(null);setError('');onChange('',false)}
 function field(set,v){set(v);reset()}
 async function search(){
  if(disabled||pending.current)return;
  let query;
  try{query=placeQuery(name,locality)}catch(e){setError(e.message);return}
  reset();const e=epoch.current;pending.current=true;setBusy(true);
  try{
   const r=candidates(await searchOne(request,query));
   if(alive.current&&epoch.current===e)setResults(r);
  }catch(err){if(alive.current&&epoch.current===e)setError(err.message??'تعذر البحث')}
  finally{pending.current=false;if(alive.current)setBusy(false)}
 }
 function choose(p){
  try{const r=selectPlace(results,p.placeId);setSelected(p);onChange(r.placeId,true);setResults(null);setError('')}
  catch(e){setError(e.message);setResults(null)}
 }
 const locked=disabled||busy;
 return <View style={{gap:8,paddingVertical:8}}>
 <Text style={{textAlign:'right',fontWeight:'700',color:'#183b35'}}>{label}</Text>
 {confirmed&&<Text style={{textAlign:'right',color:'#076458'}}>أكدت هذه المحطة: {selected?.placeId===placeId?selected.name:fixture?'معرف اختبار اصطناعي':'معرف أكده المسافر'}{selected?.placeId===placeId&&selected.address?' · '+selected.address:''}</Text>}
 <Text style={{textAlign:'right',color:'#465f59'}}>اختر المكان الصحيح، لا أول نتيجة. ابحث باسم عام مع المدينة والدولة. لا تدخل عنوانًا سكنيًا خاصًا. كل بحث صريح يستهلك طلب Places واحدًا.</Text>
 <Field label="اسم المكان أو المحطة" value={name} disabled={locked} onChangeText={v=>field(setName,v)}/>
 <Field label="المدينة والدولة / المنطقة العامة" value={locality} disabled={locked} onChangeText={v=>field(setLocality,v)}/>
 <Btn title="أوافق وأبحث عن المكان" disabled={locked||!name.trim()||!locality.trim()} onPress={search}/>
 {busy&&<ActivityIndicator accessibilityLabel="جار البحث عن المكان"/>}{error!==''&&<Warning>{error}</Warning>}
 {results&&<View style={{gap:8}}><Text style={{textAlign:'right',color:'#465f59'}}>{fixture?'نتائج اصطناعية':'Google Maps'} — مرشحات غير مؤكدة، وليست دليلًا على موعد أو توفر.</Text>{results.places.length===0&&<Warning>لا نتائج مطابقة في البحث المحدود؛ عدّل الاسم أو المدينة.</Warning>}{results.places.map(p=><View key={p.placeId} style={{padding:10,gap:6,borderWidth:1,borderRadius:10,borderColor:'#dce7e3'}}><Text style={{textAlign:'right',fontWeight:'700',color:'#183b35'}}>{p.name}</Text><Text style={{textAlign:'right',color:'#465f59'}}>{p.address??'عنوان غير متاح؛ تحقق من الهوية قبل الاختيار'}</Text>{p.mapUrl&&<Text accessibilityRole="link" style={{textAlign:'right',color:'#087d72',textDecorationLine:'underline'}} onPress={()=>Linking.openURL(p.mapUrl).catch(()=>setError('تعذر فتح الخريطة'))}>تحقق في Google Maps</Text>}<Btn title="أؤكد أن هذا هو المكان المقصود" disabled={locked} onPress={()=>choose(p)}/></View>)}</View>}
 {fixture&&/^fixture-[A-Za-z0-9_-]+$/.test(label)&&<Btn title="استخدم معرف الاختبار وأكده" disabled={locked} onPress={()=>{reset();onChange(label,true)}}/>}
 <Btn title={manual?'إخفاء الإدخال المتقدم':'إدخال معرف متحقق منه يدويًا (اختياري)'} disabled={locked} onPress={()=>setManual(v=>!v)}/>
 {manual&&<><Field label="Place ID" value={placeId??''} disabled={locked} onChangeText={v=>{setResults(null);setSelected(null);onChange(v,false)}}/><Btn title="أؤكد المعرف اليدوي" disabled={locked||!id(placeId)} selected={confirmed} onPress={()=>onChange(placeId,true)}/></>}
 {(placeId||confirmed)&&<Btn title="مسح اختيار المحطة" disabled={locked} onPress={reset}/>}
 </View>
}
