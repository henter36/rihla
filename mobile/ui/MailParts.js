// Smart booking mail parts (#184): arrivals on Trips, gaps in the program, connections in Account.
import React,{useState} from 'react';
import {Pressable,StyleSheet,View} from 'react-native';
import {Radio} from './PlaceSearch';
import {Banner,Button,Card,SectionHeader,Txt} from './components';
const {color:c,size}=require('./tokens.cjs');

export function Arrivals({items,onStart}){
 if(!items?.length)return null;
 return <View style={s.gap}>
  {items.map(a=><Card key={a.id} style={s.gap}>
   <Txt weight="bold">{a.title}</Txt>
   <Txt>{a.text}</Txt>
   {a.review&&<Txt style={s.caption}>{a.review}</Txt>}
   {onStart&&<Button title={a.cta} accessibilityHint="يعبّئ «رحلة جديدة» من الحجز لتراجعه قبل الاقتراح" onPress={()=>onStart(a.id)}/>}
  </Card>)}
 </View>;
}

export function Gaps({items,onOpenUrl}){
 if(!items?.length)return null;
 return <View style={s.gap}>
  <SectionHeader title="ما ينقص الرحلة"/>
  {items.map(g=><Card key={g.id} style={s.gap}>
   <Txt weight="bold">{g.title}</Txt>
   <Txt style={s.muted}>{g.detail}</Txt>
   {g.empty&&<Txt style={s.caption}>{g.empty}</Txt>}
   {g.options.map(o=><View key={o.id} style={s.option}>
    <Txt style={s.caption}>{o.kind}</Txt>
    <Txt weight="semibold">{o.title}</Txt>
    {o.detail&&<Txt style={s.muted}>{o.detail}</Txt>}
    {o.facts&&<Txt>{o.facts}</Txt>}
    {o.warning&&<Banner text={o.warning}/>}
    <Txt style={s.caption}>{o.source}</Txt>
    {o.url&&<Button variant="outline" title={o.cta} accessibilityHint="يفتح صفحة المزوّد؛ لا حجز داخل التطبيق" onPress={()=>onOpenUrl(o.url)}/>}
   </View>)}
  </Card>)}
  <Txt style={s.caption}>اقتراحات لا حجز: تُكمل الحجز لدى المزوّد، ثم يصلنا التأكيد على بريدك.</Txt>
 </View>;
}

export function Received({view,onReview,onUnlink}){
 if(!view)return null;
 return <View style={s.gap}>
  <Txt weight="semibold">حجوزات وصلت</Txt>
  {view.items.map(x=><View key={x.id} style={s.option}>
   <Txt>{x.text}</Txt>
   <Txt style={s.caption}>{x.status}</Txt>
   {x.warn&&<Banner text={x.warn}/>}
   {x.issues.map(t=><Banner key={t} text={t}/>)}
   {x.reviewable&&onReview&&<Button variant="outline" title={x.cta} onPress={()=>onReview(x.id)}/>}
   {x.unlink&&onUnlink&&<Button variant="quiet" title={x.unlink} accessibilityHint="يفكّ الربط فقط؛ يبقى الحجز ولا يتغير لدى المزوّد" onPress={()=>onUnlink(x.id)}/>}
  </View>)}
  {view.more&&<Txt style={s.caption}>{view.more}</Txt>}
 </View>;
}

export function BookingReviewPanel({view,busy,onConfirm,onClose}){
 const [trip,setTrip]=useState(view.preselect),[ok,setOk]=useState(false);
 return <View style={[s.gap,s.panel]}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>{view.title}</Txt>
  {view.facts.map(x=><View key={x.label} style={s.line}><Txt style={s.muted}>{x.label}</Txt><Txt weight="semibold">{x.value}</Txt></View>)}
  <Txt style={s.caption}>{view.method}</Txt>
  {view.unverified&&<Txt style={s.caption}>{view.unverified}</Txt>}
  {view.empty?<Banner text={view.empty}/>:<>
   <Txt weight="semibold">اربطه برحلة</Txt>
   <Radio label="الرحلة" options={view.trips} value={trip} onChange={setTrip}/>
   <Pressable accessibilityRole="checkbox" accessibilityState={{checked:ok}} aria-checked={ok} onPress={()=>setOk(v=>!v)} style={[s.check,ok&&s.checkOn]}>
    <Txt>{ok?'☑':'☐'} راجعتُ التفاصيل وهي مطابقة لحجزي</Txt>
   </Pressable>
   <Button title={busy?'جارٍ الربط…':'اربط الحجز'} disabled={busy||!ok||!trip} onPress={()=>onConfirm(trip)}/>
  </>}
  <Txt style={s.caption}>{view.note}</Txt>
  <Button variant="quiet" title="ليس الآن" disabled={busy} onPress={onClose}/>
 </View>;
}

export function MailConnections({items,busy,onConnect,onDisconnect}){
 if(!items)return null;
 return <View style={s.gap}>
  <Txt weight="semibold">ربط البريد</Txt>
  <Txt style={s.caption}>نقرأ رسائل الحجز والسفر فقط لاستخراج الحجوزات، ولا نرسل شيئًا ولا نطلب كلمة مرور.</Txt>
  {items.map(x=><View key={x.provider} style={s.option}>
   <View style={s.line}><Txt weight="semibold">{x.label}</Txt><Txt style={s.muted}>{x.account?`${x.account} · `:''}{x.status}</Txt></View>
   {x.synced&&<Txt style={s.caption}>{x.synced}</Txt>}
   {x.testing&&<Banner tone="info" text={x.testing}/>}
   {x.action&&<Button title={x.action} disabled={busy} onPress={()=>onConnect(x.provider)}/>}
   {x.connected&&<Button variant="quiet" title={`افصل ${x.label}`} disabled={busy} onPress={()=>onDisconnect(x.provider)}/>}
  </View>)}
 </View>;
}

const s=StyleSheet.create({
 gap:{gap:8},panel:{padding:12,borderRadius:12,borderWidth:1,borderColor:c.primary},
 check:{minHeight:44,padding:10,borderRadius:10,borderWidth:1,borderColor:c.border,justifyContent:'center'},checkOn:{borderColor:c.primary,backgroundColor:c.primarySoft},
 option:{gap:4,paddingTop:10,borderTopWidth:1,borderTopColor:c.border},
 line:{flexDirection:'row-reverse',justifyContent:'space-between',flexWrap:'wrap',gap:6},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
});

