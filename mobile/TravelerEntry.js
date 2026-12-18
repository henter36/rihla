// The traveler build's start (#306): no server choice, no development token, no legacy or
// preview screens. The server comes from the build; the session comes from production sign-in,
// which #19 delivers. Until then the build says plainly that sign-in is not available and never
// falls back to a development connection.
import React from 'react';
import WebStart from './ui/WebStart';
import {Platform,SafeAreaView,StyleSheet,Text,View} from 'react-native';
const {color:c,space,size}=require('./ui/tokens.cjs');

export default function TravelerEntry({config}){
 if(Platform.OS==='web')return <WebStart problem={config.problem}/>;
 const text=config.problem??'تسجيل الدخول غير متاح في هذه النسخة بعد. ستعمل الرحلات والحساب فور تفعيله.';
 return <SafeAreaView style={s.safe}>
  <View style={s.body} role="main">
   <Text style={s.logo} accessibilityRole="header">رِحلة</Text>
   <View style={s.card} accessibilityRole="alert"><Text style={s.text}>{text}</Text></View>
  </View>
 </SafeAreaView>;
}
const s=StyleSheet.create({
 safe:{flex:1,backgroundColor:c.bg},
 body:{flex:1,justifyContent:'center',padding:space.xl,gap:space.lg},
 logo:{fontSize:size.xxl,fontWeight:'700',color:c.text,textAlign:'right'},
 card:{backgroundColor:c.surface,borderRadius:12,borderWidth:1,borderColor:c.border,padding:space.lg},
 text:{fontSize:size.md,color:c.text,textAlign:'right',lineHeight:24},
});
