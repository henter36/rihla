// إضافة نشاط في أفضل وقت — spec §4.3, issue #74
import React,{useState} from 'react';
import {Pressable,ScrollView,StyleSheet,View} from 'react-native';
import {Banner,Button,StatusPill,Txt} from '../components';
const {color:c,space,size,radius}=require('../tokens.cjs');

function Option({o,selected,onSelect}){
 return <Pressable accessibilityRole="radio" accessibilityState={{checked:selected}} aria-checked={selected} onPress={()=>onSelect(o.id)} style={[s.option,selected&&s.optionOn]}>
  <View style={s.optionTop}><Txt weight="bold" style={{flex:1}}>{o.when}</Txt>{o.badge&&<StatusPill label={o.badge} tone="success"/>}</View>
  {o.impact.map(l=><Txt key={l.text} style={[s.line,l.tone==='warn'&&{color:c.warnFg},l.tone==='danger'&&{color:c.dangerFg},l.tone==='success'&&{color:c.successFg}]}>• {l.text}</Txt>)}
  {o.reasons.map(r=><Txt key={r} style={s.reason}>{r}</Txt>)}
 </Pressable>;
}

export default function AddActivitySheet({view,busy,error,onApprove,onCancel,onWishlist,onConsent,onAlternative}){
 const [selected,setSelected]=useState(view.options[0]?.id??null);
 const [showMore,setShowMore]=useState(false);
 const [showHow,setShowHow]=useState(false);
 const more=view.more??[];
 const blocked=!!view.infeasible||!!view.consent;
 return <ScrollView contentContainerStyle={s.body}>
  <View style={s.head}>
   <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى البرنامج" onPress={onCancel} style={s.back}><Txt style={{color:c.primary}}>→ البرنامج</Txt></Pressable>
   <Txt style={s.muted}>أين نضعه؟</Txt>
   <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>{view.title}</Txt>
   {view.subtitle!==''&&<Txt style={s.muted}>{view.subtitle}</Txt>}
  </View>
  {error&&<Banner tone="danger" text={error}/>}
  {view.evidence&&<Banner tone="info" text={view.evidence}/>}
  {view.consent&&<View style={{gap:10}}><Banner text={view.consent.text}/><Button title={busy?'جارٍ التحقق…':view.consent.action} disabled={busy} onPress={onConsent}/></View>}
  {view.infeasible&&<Banner text={view.infeasible}/>}
  {(view.alternatives??[]).length>0&&onAlternative&&<View style={{gap:8}}>
   <Txt weight="bold" accessibilityRole="header" aria-level={2}>بديل من رغباتك</Txt>
   {view.alternatives.map(a=><View key={a.id} style={s.option}>
    <Txt weight="bold">{a.title}</Txt>
    {a.detail!==''&&<Txt style={s.muted}>{a.detail}</Txt>}
    <Button variant="outline" title="جد له وقتًا بدلًا منه" disabled={busy} onPress={()=>onAlternative(a.id)}/>
   </View>)}
  </View>}
  {!blocked&&<View accessibilityRole="radiogroup" style={{gap:10}}>
   {view.options.map(o=><Option key={o.id} o={o} selected={o.id===selected} onSelect={setSelected}/>)}
   {more.length>0&&<Button variant="quiet" title={showMore?'إخفاء الأوقات الأخرى':`أوقات أخرى (${more.length})`} onPress={()=>setShowMore(x=>!x)}/>}
   {showMore&&more.map(o=><Option key={o.id} o={o} selected={o.id===selected} onSelect={setSelected}/>)}
  </View>}
  {view.howChosen&&!blocked&&<View style={{gap:4}}>
   <Button variant="quiet" title="كيف اختير هذا الوقت؟" onPress={()=>setShowHow(x=>!x)}/>
   {showHow&&<Txt style={s.muted}>{view.howChosen}</Txt>}
  </View>}
  <Txt style={s.muted}>{view.note}</Txt>
  {!view.consent&&<View style={s.actions}>
   <Button flex title={busy?'جارٍ الإنشاء…':'اعتمد هذا الموعد'} disabled={!selected||busy||blocked} onPress={()=>onApprove(selected)}/>
   <Button flex variant="quiet" title="إلغاء" onPress={onCancel}/>
  </View>}
  {view.consent&&<Button variant="quiet" title="ليس الآن" onPress={onCancel}/>}
  {onWishlist&&<Button variant={view.infeasible?'primary':'outline'} title="ليس الآن — أضفه لقائمة الرغبات" onPress={onWishlist}/>}
 </ScrollView>;
}
const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.md,paddingBottom:120},
 head:{gap:4},back:{minHeight:44,justifyContent:'center',alignSelf:'flex-end'},
 muted:{color:c.muted,fontSize:size.sm},
 option:{backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:radius.card,padding:14,gap:4},
 optionOn:{borderColor:c.primary,borderWidth:2},
 optionTop:{flexDirection:'row-reverse',alignItems:'center',gap:8},
 line:{fontSize:size.sm+1},reason:{fontSize:size.xs+1,color:c.muted},
 actions:{flexDirection:'row-reverse',gap:8},
});
