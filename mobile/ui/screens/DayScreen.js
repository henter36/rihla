// البرنامج اليومي (قراءة فقط) — spec §4.1, issue #70
import React from 'react';
import {Pressable,ScrollView,StyleSheet,View} from 'react-native';
import {Banner,Button,Card,DayChips,LegRow,NoteRow,SectionHeader,Txt,VisitCard} from '../components';
import DayNavigation from '../DayNavigation';
import {Gaps} from '../MailParts';
const rcm=require('../recheck-model.cjs');
const {color:c,space,size}=require('../tokens.cjs');

import {Visit} from '../ReferencePlan';
import VisitTimePreview from '../VisitTimePreview';
function ItemRow({item,onOpenVisit,day,visitEdit}){
 if(item.type==='visit')return <>
  {item.card?<Visit v={item.card} onOpen={()=>onOpenVisit(item)}/>:<VisitCard item={item} onPress={onOpenVisit}/>}
  {day&&<VisitTimePreview key={JSON.stringify([item.activityId,visitEdit?.model.revision])} edit={visitEdit} day={day} id={item.activityId}/>}
 </>;
 if(item.type==='leg')return <LegRow item={item}/>;
 return <NoteRow item={item}/>;
}

import JourneyOptions from '../JourneyOptions';
export default function DayScreen({view,requestId,decision,journey,visitEdit,readOnly,tripTitle,onSelectDay,onBack,onOpenVisit,onAdd,wishlist,onFindTime,onSearchWish,needsMatch,onRemoveWish,gaps,onOpenUrl,lodging,lodgingLine,onLodging,onAddFixed,bookings,onBookings,onRecheck,onReturnPlan}){
 const day=journey?.referencePlan?.days.find(d=>d.id===view.dayId);
 const sameAnchor=day?.visits.length===0&&day.legs.length===0&&view.startPlace===view.endPlace;
 return <View style={{flex:1}}>
  <View style={s.header}>
   <View style={s.headRow}>
    <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى رحلاتي" onPress={onBack} style={s.back}><Txt style={{color:c.onHeader,fontSize:size.md}}>→ رحلاتي</Txt></Pressable>
    <Txt style={{color:c.onHeaderMuted,fontSize:size.sm}}>{tripTitle}</Txt>
   </View>
   <Txt weight="bold" style={s.title} accessibilityRole="header" aria-level={1}>{view.title}{view.subtitle?` · ${view.subtitle}`:''}</Txt>
  </View>
  <View style={s.chipsBar}><DayChips chips={view.chips} onSelect={onSelectDay}/></View>
  <ScrollView key={view.dayId} contentContainerStyle={s.body}>
   {decision}
   <JourneyOptions requestId={requestId} journey={journey} dayId={view.dayId}/>
   <Gaps items={gaps} onOpenUrl={onOpenUrl}/>
   {view.empty?<Card><Txt>{view.title}</Txt></Card>:<>
    <Card style={s.summary}>
     <View style={{flex:1}}><Txt weight="semibold">{view.summary}</Txt><Txt style={{color:c.muted,fontSize:size.sm}}>{sameAnchor?view.startPlace:lodgingLine??`من ${view.startPlace} إلى ${view.endPlace}`}</Txt></View>
     {view.feasibility&&<View style={s.feas}><Txt weight="bold" style={{color:c.primary,fontSize:20,textAlign:'center'}}>{view.feasibility.score}</Txt><Txt style={{color:c.primary,fontSize:11,textAlign:'center'}}>قابلية التنفيذ</Txt></View>}
    </Card>
    {lodging&&<Card style={s.lodging}>
     <View style={{flex:1,gap:2}}>
      <Txt weight="semibold">{lodging.title}</Txt>
      {lodging.empty?<Txt style={{color:c.muted,fontSize:size.sm}}>{lodging.text}</Txt>:lodging.lines.map(l=><Txt key={l} style={{fontSize:size.sm}}>{l}</Txt>)}
     </View>
     {onLodging&&<Button variant={lodging.empty?'primary':'outline'} title={lodging.cta} onPress={onLodging}/>}
    </Card>}
    {onBookings&&bookings>0&&<Card style={s.lodging}>
     <Txt weight="semibold" style={{flex:1}}>حجوزاتي ({bookings})</Txt>
     <Button variant="outline" title="افتحها" accessibilityHint="الحجوزات وتسجيل تعديل أو إلغاء أبلغك به المزوّد" onPress={onBookings}/>
    </Card>}
    {view.warning&&<Banner text={view.warning} tone={view.warningTone}/>}
    <View style={{gap:4}}>
     {view.items.map(i=><ItemRow key={i.id} item={i} day={readOnly?null:day} visitEdit={visitEdit} onOpenVisit={onOpenVisit}/>)}
    </View>
    <DayNavigation chips={view.chips} onSelect={onSelectDay}/>
    {onRecheck&&<Button variant="outline" title={rcm.TEXT.button} accessibilityHint={rcm.TEXT.hint} onPress={onRecheck}/>}
    {onReturnPlan&&<Card style={{gap:8}}>
     <Txt weight="semibold">خطة العودة</Txt>
     <Txt style={{color:c.muted}}>متى تخرج من آخر إقامة إلى المطار أو إلى مدينتك. اقتراح فقط، لا حجز.</Txt>
     <Button variant="outline" title="اقترح خطة العودة" onPress={onReturnPlan}/>
    </Card>}
    {onAdd&&<Pressable accessibilityRole="button" accessibilityHint="اكتب النشاط وابحث عن مكانه؛ نعرض أثره قبل الإضافة" onPress={onAdd} style={s.add}><Txt weight="semibold" style={{color:c.primary,textAlign:'center'}}>+ أضف نشاطًا لهذا اليوم</Txt></Pressable>}
    {onAddFixed&&<Button variant="outline" title="+ أضف موعدًا ثابتًا" accessibilityHint="حجز أو موعد لا يتغير؛ نعرض أثره على اليوم قبل الإضافة" onPress={onAddFixed}/>}
    {wishlist&&<View style={s.wish}>
     <SectionHeader title="قائمة الرغبات" count={wishlist.count||null}/>
     {onSearchWish&&<Button title="أضف مكانًا" variant="outline" onPress={onSearchWish}/>}
     {wishlist.count===0&&<Txt style={{color:c.muted,fontSize:size.sm}}>{wishlist.empty}</Txt>}
     {wishlist.items.map(w=><Card key={w.id} style={s.wishItem}>
      <View style={{flex:1,minWidth:0}}><Txt weight="semibold">{w.title}</Txt>{needsMatch?.(w.id)&&<Txt style={{color:c.warnFg,fontSize:size.sm}}>حدّد المكان</Txt>}{w.detail!==''&&<Txt style={{color:c.muted,fontSize:size.sm}}>{w.detail}</Txt>}</View>
      <View style={s.wishActions}>
       <Button title="جد له وقتًا" onPress={()=>onFindTime(w.id)}/>
       <Button title="إزالة" variant="quiet" accessibilityHint={`يزيل ${w.title} من قائمة الرغبات`} onPress={()=>onRemoveWish(w.id)}/>
      </View>
     </Card>)}
    </View>}
   </>}
  </ScrollView>
 </View>;
}
const s=StyleSheet.create({
 header:{backgroundColor:c.header,paddingHorizontal:20,paddingTop:14,paddingBottom:8,gap:8},
 headRow:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center'},
 back:{minHeight:44,justifyContent:'center'},
 title:{color:c.onHeader,fontSize:22},
 chipsBar:{backgroundColor:c.header,paddingBottom:12},
 body:{padding:space.lg,gap:space.md,paddingBottom:120},
 summary:{flexDirection:'row-reverse',alignItems:'center',gap:12},
 lodging:{flexDirection:'row-reverse',alignItems:'center',gap:12},
 feas:{backgroundColor:c.primarySoft,borderRadius:12,paddingHorizontal:12,paddingVertical:6},
 wish:{gap:8,marginTop:8},
 wishItem:{flexDirection:'row-reverse',alignItems:'center',gap:10},
 wishActions:{gap:6},
 add:{minHeight:48,borderRadius:14,borderWidth:1.5,borderStyle:'dashed',borderColor:c.primary,justifyContent:'center'},
});
