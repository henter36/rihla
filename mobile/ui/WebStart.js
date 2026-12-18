// Web starts locally. No API source, account, provider or stored consent before sign-in.
import React,{useState} from 'react';
import {SafeAreaView,StyleSheet,View} from 'react-native';
import {Button,Txt} from './components';
import HomeScreen from './screens/HomeScreen';
import TripStart from './screens/TripStart';
const {homeView}=require('./home-model.cjs');
const {color:c,space}=require('./tokens.cjs');

export default function WebStart({connect,settings,problem,initialRequest}){
 const [start,setStart]=useState(initialRequest?{request:initialRequest}:null);
 const [notice,setNotice]=useState('');
 const unavailable=()=>setNotice(problem||'تسجيل الدخول غير متاح بعد. يمكنك تعديل طلبك هنا، ولن يُرسل أو يُحفظ.');
 const open=connect??unavailable;
 return <SafeAreaView style={s.safe}>
  {start?<TripStart initialRequest={start.request} initialStage="request" initialDestination={start.destination}
    localStart={open} onCancel={()=>{setStart(null);setNotice('')}}/>:
   <HomeScreen view={homeView({})} onStart={v=>{setNotice('');setStart(v)}}
    onTrips={()=>open(null)} onForward={()=>open(null)}>
  {settings&&<View style={s.tools}>
   <Button variant="quiet" title="إعدادات التطوير" onPress={settings}/>
   <Txt style={{color:c.muted}}>جلسة الاختبار المحلية</Txt>
   <Button variant="outline" title="متابعة" onPress={()=>open(null)}/>
  </View>}
  </HomeScreen>}
  {notice!==''&&<Txt accessibilityRole="alert" style={s.notice}>{notice}</Txt>}

 </SafeAreaView>;
}
const s=StyleSheet.create({
 safe:{flex:1,height:'100%',minHeight:0,backgroundColor:c.bg,width:'100%',maxWidth:680,alignSelf:'center'},
 tools:{flexDirection:'row-reverse',alignItems:'center',justifyContent:'center',flexWrap:'wrap',gap:space.sm,padding:space.sm},
 notice:{padding:space.md,backgroundColor:c.warnBg,color:c.warnFg},
});
