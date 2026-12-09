// الآن — spec §4.4 (during) and §5.3 (before)
import React from 'react';
import {Pressable,ScrollView,StyleSheet,View} from 'react-native';
import {Banner,Button,Card,Icon,SectionHeader,Txt} from '../components';
const {color:c,radius,space,size}=require('../tokens.cjs');
const cm=require('../checklist-model.cjs');

// A server «done» (item.fixed) cannot be unticked here; the rest are kept on the device (#411).
function Check({item,onToggle}){
 const locked=item.fixed||!onToggle;
 return <Pressable accessibilityRole="checkbox" accessibilityState={{checked:item.done,disabled:locked}} aria-checked={item.done} disabled={locked} onPress={()=>onToggle(item.id,!item.done)} style={s.check}>
  <View style={[s.box,item.done&&{backgroundColor:c.primary,borderColor:c.primary}]}>{item.done&&<Icon name="check" tint={c.onHeader} size={16}/>}</View>
  <Txt style={[{flex:1},item.done&&{color:c.muted,textDecorationLine:'line-through'}]}>{item.title}</Txt>
 </Pressable>;
}

export default function NowScreen({view,onGo,onLate,checks={},onToggleCheck=null}){
 if(view.mode==='before')return <ScrollView contentContainerStyle={{paddingBottom:120}}>
  <View style={s.head}>
   <Txt style={s.headMuted}>رحلتك القادمة</Txt>
   <Txt weight="bold" style={s.headTitle} accessibilityRole="header" aria-level={1}>{view.destination}</Txt>
   {view.countdownNumber!=null&&<View style={s.countRow} accessibilityLabel={`بعد ${view.countdownNumber} ${view.countdownUnit}`}>
    <Txt weight="bold" style={s.countNum}>{view.countdownNumber}</Txt><Txt style={s.headMuted}>{view.countdownUnit}</Txt></View>}
   {view.departure&&<Txt style={s.headMuted}>{view.departure}</Txt>}
   {view.liveFrom&&<Txt style={[s.headMuted,s.liveFrom]}>{view.liveFrom}</Txt>}
  </View>
  <View style={s.body}>
   <SectionHeader title="ما يهمّك الآن"/>
   {cm.applyChecks(view.groups,checks).map(g=><Card key={g.id}>
    <Txt weight="bold" style={{fontSize:size.xs+1,color:g.id==='this_week'?c.warnFg:c.muted}}>{g.label}</Txt>
    {g.items.map(i=><Check key={i.id} item={i} onToggle={onToggleCheck}/>)}
   </Card>)}
  </View>
 </ScrollView>;
 if(view.mode==='during')return <ScrollView contentContainerStyle={{paddingBottom:120}}>
  <View style={s.head}>
   <Txt style={s.headMuted}>{view.offline?'يعمل دون اتصال':'أنتم الآن في'}</Txt>
   <Txt weight="bold" style={s.headTitle} accessibilityRole="header" aria-level={1}>{view.current??'بين الأنشطة'}</Txt>
   {view.leaveAt&&<View style={s.leaveRow}>
    <View><Txt style={s.headMuted}>غادروا الساعة</Txt><Txt weight="bold" style={s.countNum}>{view.leaveAt}</Txt></View>
    {onGo&&<Button title="انطلق" accessibilityHint="يفتح الاتجاهات إلى النشاط التالي في تطبيق الخرائط" onPress={onGo}/>}
   </View>}
   {view.leaveHint&&<Txt style={s.headMuted}>{view.leaveHint}</Txt>}
  </View>
  <View style={s.body}>
   {view.next&&<Card><Txt style={{color:c.muted,fontSize:size.sm}}>التالي · {view.nextAt}</Txt><Txt weight="bold" style={{fontSize:size.lg}}>{view.next}</Txt></Card>}
   {view.suggestion&&<Banner text={view.suggestion}/>}
   {onLate&&!view.offline&&<Button variant="outline" title="تأخرتم؟ رتّب بقية اليوم" accessibilityHint="يعيد حساب ما بقي من اليوم دون تحريك الحجوزات" onPress={onLate}/>}
  </View>
 </ScrollView>;
 return <View style={s.body}><Card><Txt weight="bold" style={{fontSize:size.lg}}>{view.title}</Txt><Txt style={{color:c.muted}}>{view.hint}</Txt></Card></View>;
}
const s=StyleSheet.create({
 head:{backgroundColor:c.header,padding:20,gap:6},
 headMuted:{color:c.onHeaderMuted,fontSize:size.sm},
 headTitle:{color:c.onHeader,fontSize:26},
 countRow:{flexDirection:'row-reverse',alignItems:'baseline',gap:6},
 countNum:{color:c.accent,fontSize:42,lineHeight:50},
 leaveRow:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'flex-end'},
 liveFrom:{borderTopWidth:1,borderTopColor:'#2A5A55',paddingTop:10,marginTop:4,fontSize:size.xs+1},
 body:{padding:space.lg,gap:space.md},
 check:{minHeight:44,flexDirection:'row-reverse',alignItems:'center',gap:10},
 box:{width:24,height:24,borderRadius:6,borderWidth:1.5,borderColor:c.muted,alignItems:'center',justifyContent:'center'},
});
