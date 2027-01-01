// رحلاتي — spec §5.2
import React from 'react';
import {Pressable,ScrollView,StyleSheet,View} from 'react-native';
import {ActionRow,Banner,Button,Card,SectionHeader,StageProgress,Txt} from '../components';
import {Arrivals} from '../MailParts';
const {color:c,radius,space,size}=require('../tokens.cjs');
const vm=require('../view-models.cjs');

// flexible: saved flexible plans (#615, unified-fixture-client savedList), apart from dated trips.
export default function TripsScreen({view,onOriginal,onOpenTrip,onAction,onStart,onOpenOther,arrivals,onStartFrom,onOpenBooking,resume,onForward,flexible=[],onOpenFlexible}){
 const entries=vm.emptyEntries({canPlan:!!onStart,canForward:!!onForward});
 const enter=id=>(id==='booking'?onForward():onStart(id));
 return <ScrollView contentContainerStyle={s.body}>
  <View style={s.header}>
   <Txt weight="bold" style={s.h1} accessibilityRole="header" aria-level={1}>رحلاتي</Txt>
   {!resume?.readOnly&&onStart&&!view.empty&&<Button title="+ رحلة جديدة" onPress={()=>onStart('describe')}/>}
  </View>

  {resume&&<Card style={s.resume}>
   <Txt weight="semibold">{resume.title}</Txt>
   <Txt style={s.muted}>{resume.text}</Txt>
   <View style={s.row}>
    <Button flex title={resume.cta} onPress={resume.onResume}/>
    {resume.onDismiss&&<Button flex variant="quiet" title={resume.dismiss} accessibilityHint="يزيل التذكير من هذا الجهاز؛ لا يحذف شيئًا من الخادم" onPress={resume.onDismiss}/>}
   </View>
  </Card>}

  <Arrivals items={arrivals} onStart={onStartFrom}/>

  {flexible.length>0&&<View style={s.section}>
   <SectionHeader title="خطط مرنة" count={flexible.length}/>
   {flexible.map(t=><Card key={t.id} style={{gap:6}}>
    <Txt weight="semibold">{t.title}</Txt><Txt style={s.muted}>{t.text}</Txt>
    {onOpenFlexible&&<Button variant="outline" title="افتح الخطة" onPress={()=>onOpenFlexible(t.id)}/>}
   </Card>)}
  </View>}

  {view.empty&&!resume?.readOnly&&<Card style={s.empty}>
   <Txt weight="bold" style={s.h2}>{resume||flexible.length>0?'ابدأ رحلة جديدة':'ابدأ رحلتك الأولى'}</Txt>
   {entries.length===0&&<Txt style={s.muted}>يحتاج إنشاء رحلة اتصالًا بالإنترنت.</Txt>}
   {entries.map((e,i)=><View key={e.id} style={s.entry}>
    <Button title={e.title} {...(i>0?{variant:'outline'}:{})} accessibilityHint={e.hint} onPress={()=>enter(e.id)}/>
    <Txt style={s.caption}>{e.hint}</Txt>
   </View>)}
  </Card>}
  {!view.empty&&<View style={s.hero} accessibilityLabel={`الرحلة القادمة ${view.focus.title}`}>
   <View style={s.heroBody}>
    <View style={s.summary}>
     <Txt weight="bold" style={s.h2}>{view.focus.title}</Txt>
     {view.focus.countdown&&<View style={s.countdown}><Txt style={s.countdownText}>{view.focus.countdown}</Txt></View>}
    </View>
    <Txt style={s.muted}>{view.focus.meta}</Txt>
    <StageProgress stages={view.focus.stages}/>
    <View style={s.row}>
     <Button flex title={view.focus.primaryCta} onPress={()=>onOpenTrip?.(view.focus.id)}/>
     {view.focus.secondaryCta&&<Button flex variant="outline" title={view.focus.secondaryCta} onPress={()=>onAction?.({kind:'book_all',target:{}})}/>}
    </View>
   </View>
  </View>}

  {onOriginal&&<Card>
   <Txt weight="semibold">قبل اعتماد تواريخ السفر</Txt>
   <Txt style={s.muted}>يمكنك مراجعة المسودة الأصلية دون تغيير البرنامج المحفوظ.</Txt>
   <Button variant="outline" title="عرض المسودة الأصلية" onPress={onOriginal}/>
  </Card>}

  {view.warnings.map(w=><Banner key={w} text={w}/>)}

  {view.actions.length>0&&<View style={s.section}>
   {/* No button without a working action: until these can be done in the app they are reminders. */}
   <SectionHeader title={onAction?'يحتاج إجراء منك':'ما ينقص الرحلة'} count={view.actions.length}/>
   {!onAction&&<Txt style={{color:c.muted,fontSize:size.sm}}>تذكير فقط؛ لا تُنجز من التطبيق بعد.</Txt>}
   {view.actions.map(a=><ActionRow key={a.id} item={a} onPress={onAction??null}/>)}
  </View>}

  {view.bookingAttention?.length>0&&<View style={s.section}>
   <SectionHeader title="طلبات الحجز عنك" count={view.bookingAttention.length}/>
   {view.bookingAttention.map(a=><ActionRow key={a.id} item={a} onPress={onOpenBooking?()=>onOpenBooking(a.target.activityId):null}/>)}
  </View>}

  {!resume?.readOnly&&onStart&&!view.empty&&<View style={s.section}>
   <SectionHeader title="ابدأ رحلة جديدة"/>
   <View style={s.row}>{view.startOptions.map(o=><Pressable key={o.id} accessibilityRole="button" onPress={()=>onStart?.(o.id)} style={s.startCard}>
    <Txt weight="semibold" style={{fontSize:size.sm+1}}>{o.title}</Txt><Txt style={s.caption}>{o.hint}</Txt></Pressable>)}</View>
  </View>}

  {view.others.length>0&&<View style={s.section}>
   <SectionHeader title="رحلات أخرى"/>
   {view.others.map(o=><Pressable key={o.id} accessibilityRole="button" onPress={()=>onOpenOther?.(o.id)} style={s.other}>
    <View style={{flexShrink:1}}><Txt weight="semibold">{o.title}</Txt><Txt style={s.muted}>{o.subtitle}</Txt></View>
    {o.cta?<Txt weight="semibold" style={{color:c.primary,fontSize:size.sm}}>{o.cta}</Txt>:o.tag?<View style={s.tag}><Txt style={s.caption}>{o.tag}</Txt></View>:null}
   </Pressable>)}
  </View>}
 </ScrollView>;
}
const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.xl,paddingBottom:120},
 resume:{gap:8},
 empty:{gap:space.md},entry:{gap:4},
 header:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center'},
 h1:{fontSize:size.xxl},h2:{fontSize:size.xl},muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs},
 hero:{backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:radius.hero,overflow:'hidden'},
 summary:{flexDirection:'row-reverse',flexWrap:'wrap',justifyContent:'space-between',alignItems:'center',gap:space.sm},
 countdown:{backgroundColor:'rgba(15,61,57,.88)',borderRadius:8,paddingHorizontal:8,paddingVertical:3},
 countdownText:{color:c.onHeader,fontSize:size.sm-1},
 heroBody:{padding:space.lg,gap:space.md},
 row:{flexDirection:'row-reverse',gap:space.sm},
 section:{gap:space.sm+2},
 startCard:{flex:1,minHeight:88,backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:radius.card,padding:space.sm+2,gap:4,justifyContent:'center'},
 other:{minHeight:64,backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:radius.card,paddingHorizontal:space.md+2,paddingVertical:space.sm+2,flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center',gap:space.sm},
 tag:{backgroundColor:c.bg,borderRadius:8,paddingHorizontal:8,paddingVertical:3},
});
