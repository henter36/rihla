import React,{useEffect,useRef,useState} from 'react';
import {AppState,Text,View} from 'react-native';
import * as Location from 'expo-location';
const {createLocationReader}=require('./location-policy.cjs');
const read=createLocationReader(Location);
export default function LocationCapture({purpose,fixture,disabled,Button,onCapture,onInvalidate}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const alive=useRef(true),epoch=useRef(0),invalidate=useRef(onInvalidate);
 invalidate.current=onInvalidate;
 useEffect(()=>{
  alive.current=true;
  const sub=AppState.addEventListener('change',state=>{if(state==='background'){epoch.current++;invalidate.current();}});
  return()=>{alive.current=false;epoch.current++;sub.remove()};
 },[]);
 async function capture(){
  if(busy||disabled)return;
  const e=++epoch.current;onInvalidate();setBusy(true);setError('');
  try{
   const fix=await read(purpose,{fixture,isForeground:()=>alive.current&&epoch.current===e&&AppState.currentState==='active'});
   if(alive.current&&epoch.current===e&&AppState.currentState==='active')onCapture(fix);
  }catch(e){if(alive.current)setError(e.message??'تعذر تحديد الموقع؛ استخدم البديل اليدوي')}
  finally{if(alive.current)setBusy(false)}
 }
 return <View style={{gap:6}}><Text style={{textAlign:'right',color:'#465f59',fontSize:14}}>{fixture?'اختبار إذن الموقع على الجهاز؛ تُستبدل القراءة بنقطة اصطناعية قبل استخدامها.':purpose==='nearby'?'قراءة واحدة عند الطلب؛ لن تُرسل النقطة إلا عند تنفيذ البحث وبعد تقريبها.':'قراءة واحدة عند الطلب؛ ستُرسل النقطة الدقيقة إلى مزود المسار فقط بعد تأكيدها وطلب الحساب.'}</Text><Button title={busy?'جارٍ تحديد الموقع…':'استخدم موقعي بإذن وقت الاستخدام'} disabled={disabled||busy} onPress={capture}/>{error!==''&&<Text accessibilityRole="alert" style={{textAlign:'right',color:'#9f2822'}}>{error}</Text>}</View>
}
