// The shell's smaller destinations (owner, 14 Dec: Codex v28): «المزيد» (it holds «حسابي»), and
// «المساعد» and «استكشف» until they are built (plan phase 4). Each says what works today and
// offers a real action; none is a button that only says «قريبًا».
import React from 'react';
import {Pressable,ScrollView,StyleSheet,View} from 'react-native';
import {Button,Card,Icon,Txt} from '../components';
const {color:c,space,size}=require('../tokens.cjs');

const SOON={
 assistant:{title:'المساعد',text:'المحادثة مع مساعد رِحلة لم تُفعّل بعد. صف وجهتك عند بدء رحلة جديدة، وتُعدّ الرحلة لك.'},
 explore:{title:'استكشف',text:'تصفح الأماكن والمجموعات لم يُفعّل بعد. ابدأ رحلة بوجهتك ونقترح لك أماكنها.'},
};

export function SoonTab({id,onStart}){
 const t=SOON[id];
 return <ScrollView contentContainerStyle={s.body}>
  <Txt weight="bold" style={s.title} accessibilityRole="header" aria-level={1}>{t.title}</Txt>
  <Card style={s.gap}><Txt style={s.text}>{t.text}</Txt>{onStart&&<Button title="ابدأ رحلة جديدة" onPress={()=>onStart({stage:'hub'})}/>}</Card>
 </ScrollView>;
}

function Entry({icon,title,text,onPress}){
 return <Pressable accessibilityRole="button" accessibilityLabel={`${title}، ${text}`} onPress={onPress} style={s.entry}>
  <View style={s.icon}><Icon name={icon} tint={c.primary} size={20}/></View>
  <View style={{flex:1,minWidth:0}}><Txt weight="semibold">{title}</Txt><Txt style={s.caption}>{text}</Txt></View>
 </Pressable>;
}

export function MoreScreen({onAccount,onStart,onClose}){
 return <ScrollView contentContainerStyle={s.body}>
  <Pressable accessibilityRole="button" onPress={onClose} style={s.back}><Txt style={{color:c.primary}}>→ رجوع</Txt></Pressable>
  <Txt weight="bold" style={s.title} accessibilityRole="header" aria-level={1}>المزيد</Txt>
  <Entry icon="account" title="حسابي" text="التفضيلات والبريد والخصوصية" onPress={onAccount}/>
  {onStart&&<Entry icon="trips" title="رحلة جديدة" text="اختر كيف تود البدء" onPress={()=>onStart({stage:'hub'})}/>}
 </ScrollView>;
}

// The top line: the name, and «المزيد» (v28 keeps it beside the bar, not as a sixth tab; the points balance there waits for the owner's decision).
export function ShellHeader({onMore,active}){
 return <View style={s.header}>
  <Txt weight="bold" style={s.brand}>رِحلة</Txt>
  <Pressable accessibilityRole="button" accessibilityLabel="المزيد" accessibilityState={{selected:active}} onPress={onMore} style={s.more}>
   <Icon name="more" tint={active?c.primary:c.text} size={20}/><Txt style={{fontSize:size.sm,color:active?c.primary:c.text}}>المزيد</Txt>
  </Pressable>
 </View>;
}

const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.lg,paddingBottom:120},
 gap:{gap:12},title:{fontSize:size.xl},text:{fontSize:size.md,lineHeight:26},caption:{color:c.muted,fontSize:size.sm},
 back:{alignSelf:'flex-end',paddingVertical:6,minHeight:44,justifyContent:'center'},
 entry:{minHeight:64,flexDirection:'row-reverse',alignItems:'center',gap:space.md,backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:14,padding:space.md},
 icon:{width:40,height:40,borderRadius:12,alignItems:'center',justifyContent:'center',backgroundColor:c.primarySoft},
 header:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center',paddingHorizontal:space.lg,paddingVertical:4,borderBottomWidth:1,borderBottomColor:c.divider,backgroundColor:c.surface},
 brand:{fontSize:size.lg,color:c.primary},
 more:{minHeight:44,minWidth:44,flexDirection:'row-reverse',alignItems:'center',gap:6,paddingHorizontal:8},
});
