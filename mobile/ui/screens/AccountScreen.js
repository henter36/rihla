// حسابي — spec §5.4
import React from 'react';
import {ScrollView,StyleSheet,View} from 'react-native';
import {Banner,Button,Card,ListRow,ToggleRow,Txt} from '../components';
import {BookingReviewPanel,MailConnections,Received} from '../MailParts';
const {color:c,radius,space,size}=require('../tokens.cjs');

export default function AccountScreen({view,name,onCopyAddress,onToggle,onOpen,error,offlineInfo,onOfflineToggle,mail}){
 return <ScrollView contentContainerStyle={s.body}>
  <View style={s.profile}>
   <View style={s.avatar}><Txt weight="bold" style={{color:c.onHeader,fontSize:22,textAlign:'center'}}>{(name??'؟').slice(0,1)}</Txt></View>
   <View style={{flex:1}}><Txt weight="bold" style={{fontSize:24}} accessibilityRole="header" aria-level={1}>{name??'حسابي'}</Txt><Txt style={s.muted}>الخطة المجانية</Txt></View>
  </View>
  {error&&<Banner tone="danger" text={error}/>}

  {view.inbox&&<Card>
   <Txt weight="bold" style={s.h2}>بريد الحجوزات</Txt>
   {view.inbox.configured?<>
   <Txt style={s.muted}>حوّل أي تأكيد حجز إلى عنوانك الخاص، ونربطه بالنشاط المناسب في برنامجك.</Txt>
   <View style={s.address}>
    <Txt selectable style={s.addressText}>{view.inbox.address}</Txt>
    <Button title="نسخ" onPress={()=>onCopyAddress?.(view.inbox.address)}/>
   </View>
   <Txt style={s.caption}>{view.inbox.senders}</Txt>
   {view.inbox.pending&&<Banner tone="info" text={view.inbox.pending}/>}
   </>:<Txt style={s.muted}>{view.inbox.message}</Txt>}
   {mail?.review&&<BookingReviewPanel key={mail.review.title+mail.review.facts[1]?.value} view={mail.review} busy={mail.busy} onConfirm={mail.onConfirmReview} onClose={mail.onCloseReview}/>}
   {mail&&!mail.review&&<Received view={mail.received} onReview={mail.onReview} onUnlink={mail.onUnlink}/>}
   {mail&&<MailConnections items={mail.connections} busy={mail.busy} onConnect={mail.onConnect} onDisconnect={mail.onDisconnect}/>}
  </Card>}

  {view.available===false&&<Banner tone="info" text="تفضيلات السفر غير متاحة من الخادم بعد؛ القيم أدناه افتراضية."/>}
  <View style={s.group}>
   <View style={s.groupHead}><Txt weight="bold" style={s.h2}>تفضيلات السفر</Txt><Txt style={s.muted}>تُطبّق على كل برنامج جديد، ويمكن تغييرها لكل رحلة</Txt></View>
   {view.preferences.map(p=><ListRow key={p.id} label={p.label} value={p.value} onPress={()=>onOpen?.(p.id)}/>)}
   {view.toggles.map(t=><ToggleRow key={t.id} label={t.label} hint={t.hint} value={t.value} onValueChange={v=>onToggle?.(t.id,v)}/>)}
   {mail?.homeBase&&<ListRow label="مدينة السكن" value={mail.homeBase.value} onPress={()=>onOpen?.('homeBase')}/>}
   <ListRow label="أماكن لا أريدها" value={String(view.excluded)}/>
  </View>

  {offlineInfo?.available&&<View style={s.group}>
   <View style={s.groupHead}><Txt weight="bold" style={s.h2}>القراءة دون اتصال</Txt><Txt style={s.muted}>نسخة من آخر برنامج معتمد وأقل تفاصيل الحجوزات، على هذا الجهاز فقط. لا جوازات ولا مرفقات.</Txt></View>
   <ToggleRow label="احفظ نسخة للعمل دون اتصال" hint={offlineInfo.freshness??(offlineInfo.optedIn?'تُحدَّث عند كل اتصال':'غير مفعّل')} value={offlineInfo.optedIn} onValueChange={onOfflineToggle}/>
  </View>}
  {/* Companions, passports, notifications, locale and support return as each is built; no row that opens nothing. */}
  <View style={s.group}>
   <View style={s.groupHead}><Txt weight="bold" style={s.h2}>الحساب والخصوصية</Txt></View>
   <ListRow label="بياناتي: تصدير أو حذف" value="أين تُخزّن؟" onPress={()=>onOpen?.('data')}/>
  </View>
 </ScrollView>;
}
const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.lg,paddingBottom:120},
 profile:{flexDirection:'row-reverse',alignItems:'center',gap:space.md},
 avatar:{width:56,height:56,borderRadius:28,backgroundColor:c.primary,alignItems:'center',justifyContent:'center'},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},h2:{fontSize:size.lg},
 address:{flexDirection:'row-reverse',alignItems:'center',gap:space.sm,backgroundColor:c.bg,borderRadius:12,padding:6,paddingLeft:6,paddingRight:12},
 addressText:{flex:1,textAlign:'left',writingDirection:'ltr',fontSize:size.sm+1},
 group:{backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:16,overflow:'hidden'},
 groupHead:{paddingHorizontal:space.lg,paddingTop:14,paddingBottom:6,gap:2},
});
