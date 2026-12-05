// Traveler shell: three fixed destinations (رحلاتي · الآن · حسابي) — spec §5.
import React,{useCallback,useEffect,useMemo,useState} from 'react';
import {ActivityIndicator,Platform,SafeAreaView,StyleSheet,View} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {useFonts,IBMPlexSansArabic_400Regular,IBMPlexSansArabic_500Medium,IBMPlexSansArabic_600SemiBold,IBMPlexSansArabic_700Bold} from '@expo-google-fonts/ibm-plex-sans-arabic';
import {AssistantFab,Banner,Button,TabBar,Txt} from './components';
import TripsScreen from './screens/TripsScreen';
import NowScreen from './screens/NowScreen';
import AccountScreen from './screens/AccountScreen';
import DayScreen from './screens/DayScreen';
import ActivityScreen from './screens/ActivityScreen';
const {color:c}=require('./tokens.cjs');
const nav=require('./nav-policy.cjs');
const vm=require('./view-models.cjs');
const dm=require('./day-model.cjs');
const am=require('./activity-model.cjs');

export default function AppShell({source,today,name,onExit}){
 const [fontsLoaded]=useFonts({IBMPlexSansArabic_400Regular,IBMPlexSansArabic_500Medium,IBMPlexSansArabic_600SemiBold,IBMPlexSansArabic_700Bold});
 const [data,setData]=useState(null),[error,setError]=useState(''),[dest,setDest]=useState(null),[note,setNote]=useState('');
 const [program,setProgram]=useState(null);// {tripId,title,model,dayId,visit}
 const openVisit=async(item,dayId)=>{
  let offers=null;
  // offers is a proposed endpoint (C6, #65); a 404 just means no partner products yet.
  try{offers=await source.get(`/trips/${program.tripId}/activities/${item.activityId}/offers`)}catch(e){if(e.status!==404)setNote('تعذر تحميل خيارات الحجز')}
  setProgram(p=>({...p,visit:{itemId:item.id,dayId,offers}}));
 };
 const openProgram=async tripId=>{
  try{setError('');const model=await source.get(`/trips/${tripId}/model`);const t=data.trips.trips.find(x=>x.id===tripId);setProgram({tripId,title:t?.destination??'',model,dayId:null})}
  catch(e){setNote(e.status===404?'لا يتوفر برنامج لهذه الرحلة في المعاينة.':(e.message||'تعذر فتح البرنامج'))}
 };
 const load=useCallback(async()=>{
  try{
   setError('');
   const trips=await source.get('/me/trips');
   const focus=nav.focusTrip(trips.trips);
   // Preferences and booking inbox are still 'proposed' on the live server (C5 #64, inbox deferred):
   // a 404/405 there must not block Trips and Now.
   const optional=path=>source.get(path).catch(e=>{if(e.status===404||e.status===405)return null;throw e});
   const [actions,now,preferences,inbox]=await Promise.all([
    focus?source.get(`/trips/${focus.id}/actions`):null,
    focus?source.get(`/trips/${focus.id}/now`):{phase:'none'},
    optional('/me/preferences'),optional('/me/booking-inbox'),
   ]);
   setData({trips,actions,now,preferences,inbox,focus});
   setDest(d=>d??nav.initialDestination(nav.phaseOf(focus)));
  }catch(e){setError(e.message||'تعذر تحميل البيانات')}
 },[source]);
 useEffect(()=>{load()},[load]);

 const views=useMemo(()=>data&&{
  trips:vm.tripsView({trips:data.trips,actions:data.actions,today}),
  now:vm.nowView({now:data.now,trip:data.focus}),
  account:vm.accountView({preferences:data.preferences,inbox:data.inbox}),
 },[data,today]);

 const toggle=async(id,value)=>{
  if(!data.preferences){setNote('تفضيلات السفر غير متاحة من الخادم بعد.');return}
  try{const next=await source.put('/me/preferences',{...data.preferences,[id]:value});setData(d=>({...d,preferences:next}))}
  catch(e){setError(e.status===409?'تغيّرت التفضيلات من جهاز آخر؛ حدّثنا الصفحة.':e.message);load()}
 };
 const soon=label=>setNote(`«${label}» يأتي في المرحلة التالية من التنفيذ.`);

 if(!fontsLoaded||(!data&&!error))return <SafeAreaView style={s.center}><ActivityIndicator color={c.primary}/></SafeAreaView>;
 if(!data)return <SafeAreaView style={s.center}><Banner tone="danger" text={error}/><Button title="أعد المحاولة" onPress={load}/></SafeAreaView>;
 const phase=nav.phaseOf(data.focus);
 return <SafeAreaView style={s.safe}>
  {(source.preview||onExit)&&<View style={s.preview}><Txt style={s.previewText}>{source.preview?'معاينة ببيانات تجريبية من العقد — ليست رحلة حقيقية':'متصل بخادم التطوير المحلي'}</Txt>{onExit&&<Txt accessibilityRole="button" onPress={onExit} style={[s.previewText,{textDecorationLine:'underline'}]}>خروج</Txt>}</View>}
  {note!==''&&<View style={{padding:12}}><Banner tone="info" text={note}/></View>}
  <View style={{flex:1}}>
   {dest==='trips'&&program?.visit&&<ActivityScreen view={am.activityView({model:program.model,dayId:program.visit.dayId,itemId:program.visit.itemId,offers:program.visit.offers})}
     onBack={()=>setProgram(p=>({...p,visit:null}))} onAction={a=>soon(a.label)} onError={setNote}/>}
   {dest==='trips'&&program&&!program.visit&&<DayScreen view={dm.dayProgramView({model:program.model,dayId:program.dayId,today})} tripTitle={program.title}
     onSelectDay={dayId=>setProgram(p=>({...p,dayId}))} onBack={()=>setProgram(null)} onOpenVisit={item=>openVisit(item,dm.dayProgramView({model:program.model,dayId:program.dayId,today}).dayId)} onAdd={()=>soon('إضافة نشاط')}/>}
   {dest==='trips'&&!program&&<TripsScreen view={views.trips} onOpenTrip={id=>openProgram(id)} onAction={a=>soon(a.cta??'الحجز')} onStart={()=>soon('بدء رحلة')} onOpenOther={()=>soon('فتح الرحلة')}/>}
   {dest==='now'&&<NowScreen view={views.now} onGo={()=>soon('الاتجاهات')}/>}
   {dest==='account'&&<AccountScreen view={views.account} name={name} error={error} onToggle={toggle} onOpen={()=>soon('هذا الإعداد')}
     onCopyAddress={a=>Clipboard.setStringAsync(a).then(()=>setNote('نُسخ العنوان')).catch(()=>setError('تعذر النسخ'))}/>}
   {nav.showsAssistant(dest)&&!program?.visit&&<AssistantFab onPress={()=>soon('المساعد')}/>}
  </View>
  <TabBar active={dest} onSelect={d=>{setNote('');setDest(d)}} badge={phase==='during'?null:views.trips.badge} live={nav.isLive(phase)}/>
 </SafeAreaView>;
}
const s=StyleSheet.create({
 safe:{flex:1,backgroundColor:c.bg,paddingTop:Platform.OS==='android'?24:0},
 center:{flex:1,alignItems:'center',justifyContent:'center',gap:12,padding:24,backgroundColor:c.bg},
 preview:{backgroundColor:c.warnBg,paddingHorizontal:12,paddingVertical:6,flexDirection:'row-reverse',justifyContent:'space-between'},
 previewText:{color:c.warnFg,fontSize:12},
});
