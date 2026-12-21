// Isolated web acceptance surface for the owner-approved #786 sample.
// The normal start, V2 whole journey and flexible trip flows stay untouched.
import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {ActivityIndicator,SafeAreaView,ScrollView,View} from 'react-native';
import {useFonts,IBMPlexSansArabic_400Regular,IBMPlexSansArabic_500Medium,IBMPlexSansArabic_600SemiBold,IBMPlexSansArabic_700Bold} from '@expo-google-fonts/ibm-plex-sans-arabic';
import {Banner,Button,Card,Txt} from './components';
import {ResultSourceContext} from './fixture-context';
import ReferencePlan from './ReferencePlan';
const {color:c,size}=require('./tokens.cjs');
const {datedApi,view}=require('./dated-fixture-client.cjs');

function DatedProgram({envelope,onSave,disabled}){
 const {title,range,plan,journey}=view(envelope);
 return <>
  <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header">{title}</Txt>
  <Txt>{range} · الوجهة مؤرخة، السفر من وإلى الوجهة غير محسوم</Txt>
  <Banner text="التواريخ والأيام والمبيت في الوجهة مبدئية حتى تُحسم رحلة الذهاب والعودة. التكلفة الإجمالية غير معلومة."/>
  <ReferencePlan view={plan} datedJourney={journey}/>
  {onSave&&<Button title="احفظ للتخطيط" disabled={disabled} onPress={onSave}/>}
 </>;
}

function TripList({state,onOpen,onStage,disabled,stageAttempted}){
 return <Card style={{gap:8}}>
  <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header">رحلاتي</Txt>
  {state.trips.map(row=><View key={row.id} style={{gap:8}}>
   <Txt weight="semibold">{row.destination.value}</Txt>
   <Txt>{view(state.current).range} · محفوظة للتخطيط</Txt>
   <Button title="افتح الرحلة" variant="outline" disabled={disabled} onPress={()=>onOpen(row.id)}/>
  </View>)}
  {!state.current&&<>
   <Txt>عينة مدريد وإشبيلية، 22–25 ديسمبر 2026، دون تحديد مدينة المغادرة.</Txt>
   {stageAttempted?<Txt>تحقق من الطلب السابق فقط؛ لن نعيد تجهيزه في هذه الجلسة.</Txt>:
    <Button title="أعدّ عينة الاختبار" disabled={disabled} onPress={onStage}/>}
  </>}
 </Card>;
}

export default function DatedFixtureSession({source,onExit}){
 const [fontsLoaded]=useFonts({IBMPlexSansArabic_400Regular,IBMPlexSansArabic_500Medium,IBMPlexSansArabic_600SemiBold,IBMPlexSansArabic_700Bold});
 const api=useMemo(()=>datedApi(source),[source]);
 const [state,setState]=useState(null),[opened,setOpened]=useState(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(false);
 const lock=useRef(false),attempts=useRef({stage:false,save:false});
 const run=useCallback(async(action,apply)=>{
  if(lock.current)return;
  lock.current=true;setBusy(true);setError(false);
  try{apply(await action())}catch{setError(true)}
  finally{lock.current=false;setBusy(false)}
 },[]);
 const refresh=useCallback(()=>run(api.discover,result=>{setState(result);setOpened(null)}),[api,run]);
 useEffect(()=>{void refresh()},[refresh]);
 function stage(){
  if(lock.current||attempts.current.stage)return;
  attempts.current.stage=true;
  void run(api.stage,setState);
 }
 function save(){
  if(lock.current||attempts.current.save)return;
  attempts.current.save=true;
  void run(()=>api.save(state.current),setState);
 }
 const open=id=>void run(()=>api.open(state,id),setOpened);
 const preview=state?.current?.status==='preview';
 return <ResultSourceContext.Provider value="synthetic"><SafeAreaView style={{flex:1,backgroundColor:c.bg}}>
  <ScrollView contentContainerStyle={{padding:16,gap:12,paddingBottom:40}}>
   <Txt weight="bold" style={{fontSize:size.xxl,color:c.primary}}>رِحلة</Txt>
   <Banner text="اختبار اصطناعي ثابت — لا بحث حي ولا حجز"/>
   {onExit&&<Button title="خروج" variant="quiet" disabled={busy} onPress={onExit}/>}
   {(!fontsLoaded||busy)&&<ActivityIndicator color={c.primary} accessibilityLabel="نتحقق من الرحلة"/>}
   {error&&<Banner tone="danger" text="تعذّر التحقق من الطلب أو الحفظ. لن نعيد إرساله؛ تحقق من الحالة السابقة فقط."/>}
   {!opened&&<Button title="تحقق من الطلب السابق" variant="outline" disabled={busy} onPress={refresh}/>}
   {fontsLoaded&&state&&opened&&<>
    <Button title="رحلاتي" variant="outline" disabled={busy} onPress={()=>setOpened(null)}/>
    <DatedProgram envelope={opened}/>
   </>}
   {fontsLoaded&&state&&!opened&&preview&&<>
    <DatedProgram envelope={state.current} disabled={busy||error||attempts.current.save} onSave={save}/>
    {attempts.current.save&&<Txt>للتحقق من الحفظ استخدم قراءة الطلب السابق فقط.</Txt>}
   </>}
   {fontsLoaded&&state&&!opened&&!preview&&<TripList state={state} onOpen={open} onStage={stage}
    disabled={busy||error} stageAttempted={attempts.current.stage}/>}
  </ScrollView>
 </SafeAreaView></ResultSourceContext.Provider>;
}
