// Shared by the full-screen flows opened from a day (#308 المبيت، #309 موعد ثابت).
import React from 'react';
import {Pressable,StyleSheet,View} from 'react-native';
import {Button,Txt} from './components';
const {color:c,space,size}=require('./tokens.cjs');

// The screen passes its own level-1 heading as children.
export function FlowHeader({subtitle,onCancel,children}){
 return <View style={{gap:4}}>
  <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى البرنامج" onPress={onCancel} style={flow.back}><Txt style={{color:c.primary}}>→ البرنامج</Txt></Pressable>
  {children}
  <Txt style={flow.muted}>{subtitle}</Txt>
 </View>;
}
// The flow's last row: the review button and «إلغاء».
export function FlowActions({title,busy,onReview,onCancel}){
 return <View style={flow.row}>
  <Button flex title={busy?'جارٍ الحساب…':title} disabled={busy} onPress={onReview}/>
  <Button flex variant="quiet" title="إلغاء" onPress={onCancel}/>
 </View>;
}
export const flow=StyleSheet.create({
 h1:{fontSize:size.xl},
 body:{padding:space.lg,gap:space.md,paddingBottom:120},
 back:{minHeight:44,justifyContent:'center',alignSelf:'flex-end'},
 gap:{gap:8},row:{flexDirection:'row-reverse',alignItems:'center',gap:8},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
 input:{minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
});
