// بطاقة النشاط — spec §4.2, issue #71 (read-only; actions open later phases)
import React from 'react';
import {Linking,Pressable,ScrollView,StyleSheet,View} from 'react-native';
import {Banner,Button,Card,StatusPill,Txt} from '../components';
const {color:c,space,size,radius}=require('../tokens.cjs');

function Offer({o,onOpen}){
 return <View style={s.offer}>
  <View style={s.offerTop}>
   <Txt weight="semibold" style={{fontSize:size.md}}>{o.name}</Txt>
   {o.affiliate&&<StatusPill label="رابط شراكة" tone="neutral"/>}
  </View>
  <Txt style={s.muted}>{o.availability}{o.cancellation?` · ${o.cancellation}`:''}{o.rating?` · ${o.rating}`:''}</Txt>
  <View style={s.offerBottom}>
   <Txt weight="semibold">{o.price}</Txt>
   <Button title="افتح لدى الشريك" variant={o.available?'primary':'quiet'} disabled={!o.available} onPress={()=>onOpen(o)} accessibilityHint="يفتح موقع الشريك خارج التطبيق"/>
  </View>
 </View>;
}

export default function ActivityScreen({view,onBack,onAction,onError}){
 const open=o=>Linking.openURL(o.link).catch(()=>onError?.('تعذر فتح الرابط'));
 return <ScrollView contentContainerStyle={{paddingBottom:120}}>
  <View style={s.hero} accessibilityLabel="لا صورة مرخّصة بعد">
   <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى البرنامج" onPress={onBack} style={s.back}><Txt style={{color:c.onHeader}}>→ البرنامج</Txt></Pressable>
  </View>
  <View style={s.body}>
   <View style={{gap:4}}>
    <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>{view.title}</Txt>
    {view.place&&<Txt style={s.muted}>{view.place}</Txt>}
    {view.flags.length>0&&<View style={s.row}>{view.flags.map(fl=><StatusPill key={fl} label={fl}/>)}</View>}
   </View>

   <View style={s.grid}>{view.facts.map(fct=><View key={fct.label} style={s.fact}><Txt style={s.factLabel}>{fct.label}</Txt><Txt weight="semibold" style={{fontSize:size.sm+1}}>{fct.value}</Txt></View>)}</View>

   <Card>
    <Txt weight="bold" style={{fontSize:size.lg}}>{view.booking.title}</Txt>
    {view.booking.state==='confirmed'&&<><StatusPill label="مؤكد" tone="success"/>{view.booking.detail!==''&&<Txt style={s.muted}>{view.booking.detail}</Txt>}</>}
    {view.booking.state==='offers'&&<>{view.booking.offers.map(o=><Offer key={o.id} o={o} onOpen={open}/>)}<Txt style={s.caption}>{view.booking.note}</Txt></>}
    {view.booking.state==='none'&&<Txt style={s.muted}>{view.booking.note}</Txt>}
   </Card>

   <Card>
    <Txt weight="bold" style={{fontSize:size.lg}}>المصادر</Txt>
    {view.sourcesNote&&<Txt style={s.muted}>{view.sourcesNote}</Txt>}
    {view.sources.map(src=><Pressable key={src.id} accessibilityRole="link" onPress={()=>Linking.openURL(src.url).catch(()=>onError?.('تعذر فتح الرابط'))}>
     <Txt style={{color:c.primary,textDecorationLine:'underline'}}>{src.label}</Txt><Txt style={s.caption}>{src.status}{src.at?` · ${src.at}`:''}</Txt></Pressable>)}
   </Card>

   {view.actions.length>0&&<View style={s.actions}>{view.actions.map(a=><Button key={a.id} flex title={a.label} variant={a.id==='remove'?'quiet':'outline'} onPress={()=>onAction?.(a)}/>)}</View>}
   {view.booking.state==='confirmed'&&<Banner tone="info" text="تعديل الحجز المؤكد أو إلغاؤه يتم لدى مزوّده، ثم يُستورد التغيير هنا."/>}
  </View>
 </ScrollView>;
}
const s=StyleSheet.create({
 hero:{height:180,backgroundColor:'#B7BFB0',padding:16},
 back:{alignSelf:'flex-end',minHeight:44,paddingHorizontal:12,borderRadius:10,backgroundColor:'rgba(15,61,57,.75)',justifyContent:'center'},
 body:{padding:space.lg,gap:space.md},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
 row:{flexDirection:'row-reverse',flexWrap:'wrap',gap:6},
 grid:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},
 fact:{width:'48%',flexGrow:1,backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:12,padding:10,gap:2},
 factLabel:{color:c.muted,fontSize:12},
 offer:{borderTopWidth:1,borderTopColor:c.divider,paddingTop:10,gap:6},
 offerTop:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center'},
 offerBottom:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center',gap:8},
 actions:{flexDirection:'row-reverse',gap:8},
});
