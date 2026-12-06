// بياناتي والخصوصية — spec §5.4، issue #30.
import React,{useState} from 'react';
import {Pressable,ScrollView,StyleSheet,View} from 'react-native';
import {Banner,Button,Card,SectionHeader,StatusPill,Txt} from '../components';
const {confirmation}=require('../privacy-model.cjs');
const {color:c,space,size}=require('../tokens.cjs');

function Confirm({text,busy,onConfirm,onCancel}){
 return <Card style={[s.confirm,text.danger&&{borderColor:c.dangerFg}]}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>{text.title}</Txt>
  <Txt style={s.muted}>{text.body}</Txt>
  <View style={s.actions}>
   <Button flex title={busy?'جارٍ الإرسال…':text.cta} disabled={busy} onPress={onConfirm}/>
   <Button flex variant="quiet" title="تراجع" disabled={busy} onPress={onCancel}/>
  </View>
 </Card>;
}

export default function PrivacyScreen({view,busy,error,preview=false,onBack,onRevoke,onRequest,onCancelRequest,onDownload}){
 const [pending,setPending]=useState(null);// {kind:'revoke'|'export'|'delete', id?}
 const text=pending&&view.available?confirmation(pending,view):null;
 const confirm=()=>{
  const done=()=>setPending(null);
  if(pending.kind==='revoke')onRevoke(pending.id,done);
  else if(pending.kind==='cancel')onCancelRequest(pending.id,done);
  else onRequest(pending.kind,done);
 };
 const isPending=(kind,id)=>pending?.kind===kind&&pending?.id===id;
 return <ScrollView contentContainerStyle={s.body}>
  <View style={s.head}>
   <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى حسابي" onPress={onBack} style={s.back}><Txt style={{color:c.primary}}>→ حسابي</Txt></Pressable>
   <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>بياناتي والخصوصية</Txt>
  </View>
  {error&&<Banner tone="danger" text={error}/>}
  {preview&&<Banner tone="info" text="معاينة: لا يُحذف ولا يُصدَّر شيء فعليًا. مواعيد التنفيذ المعروضة توضيحية حتى يعمل التنفيذ التلقائي على الخادم."/>}
  {!view.available&&<Banner tone="info" text={view.message}/>}
  {view.available&&<>
   <Card style={s.gap}>
    <Txt weight="bold" style={s.h2}>أين تُخزّن بياناتك</Txt>
    <Txt>{view.storage.location}</Txt>
    <Txt style={s.muted}>{view.storage.backups}</Txt>
   </Card>

   <View style={s.gap}>
    <SectionHeader title="ما نحتفظ به ولماذا"/>
    {view.categories.map(x=><Card key={x.id} style={s.row}><Txt weight="semibold">{x.label}</Txt><Txt style={s.muted}>{x.detail}</Txt></Card>)}
   </View>

   <View style={s.gap}>
    <SectionHeader title="الأذونات"/>
    <Txt style={s.muted}>سحب إذن يوقف هذا التكامل وحده، وتبقى بقية رِحلة تعمل.</Txt>
    {view.noIntegrations&&<Txt style={s.muted}>{view.noIntegrations}</Txt>}
    {view.integrations.map(i=><Card key={i.id} style={s.row}>
     <View style={s.line}><Txt weight="semibold" style={{flex:1}}>{i.label}</Txt><StatusPill label={i.status.label} tone={i.status.tone}/></View>
     <Txt style={s.muted}>{i.purpose}</Txt>
     <Txt style={s.caption}>{[i.access,i.since].filter(Boolean).join(' · ')}</Txt>
     {i.canRevoke&&!isPending('revoke',i.id)&&<Button variant="outline" title="اسحب الإذن" accessibilityHint={i.onRevoke} onPress={()=>setPending({kind:'revoke',id:i.id})}/>}
     {isPending('revoke',i.id)&&text&&<Confirm text={text} busy={busy} onConfirm={confirm} onCancel={()=>setPending(null)}/>}
    </Card>)}
   </View>

   <View style={s.gap}>
    <SectionHeader title="طلبات التصدير والحذف"/>
    {view.requests.map(r=><Card key={r.id} style={s.row}>
     <View style={s.line}><Txt weight="semibold" style={{flex:1}}>{r.title}</Txt><StatusPill label={r.status.label} tone={r.status.tone}/></View>
     <Txt style={s.caption}>{r.date}</Txt>
     {r.note&&<Txt style={s.muted}>{r.note}</Txt>}
     {r.schedule&&<Txt style={s.muted}>{r.schedule}</Txt>}
     {r.canDownload&&<Button variant="outline" title={busy?'جارٍ التجهيز…':'نزّل نسخة بياناتي'} disabled={busy} accessibilityHint="ملف JSON تحفظه أو ترسله بنفسك" onPress={()=>onDownload(r.id)}/>}
     {r.canCancel&&!isPending('cancel',r.id)&&<Button variant="quiet" title="ألغِ طلب الحذف" onPress={()=>setPending({kind:'cancel',id:r.id})}/>}
     {isPending('cancel',r.id)&&text&&<Confirm text={text} busy={busy} onConfirm={confirm} onCancel={()=>setPending(null)}/>}
    </Card>)}
    {(pending?.kind==='export'||pending?.kind==='delete')&&text
     ?<Confirm text={text} busy={busy} onConfirm={confirm} onCancel={()=>setPending(null)}/>
     :<View style={s.gap}>
      <Button variant="outline" title={view.canExport?'اطلب نسخة من بياناتي':'طلب النسخة قيد المعالجة'} disabled={!view.canExport} onPress={()=>setPending({kind:'export'})}/>
      <Button variant="quiet" title={view.canDelete?'اطلب حذف بياناتي':'طلب الحذف قيد المعالجة'} disabled={!view.canDelete} onPress={()=>setPending({kind:'delete'})}/>
     </View>}
   </View>
  </>}
 </ScrollView>;
}
const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.lg,paddingBottom:120},
 head:{gap:6},back:{alignSelf:'flex-end',paddingVertical:6,minHeight:44,justifyContent:'center'},
 gap:{gap:8},row:{gap:4},
 line:{flexDirection:'row-reverse',alignItems:'center',gap:8},
 actions:{flexDirection:'row-reverse',gap:8,marginTop:4},
 confirm:{gap:6,borderWidth:1.5,marginTop:6},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},h2:{fontSize:size.lg},
});
