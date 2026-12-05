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

export default function AddActivitySheet({view,busy,error,onApprove,onCancel,onWishlist}){
 const [selected,setSelected]=useState(view.options[0]?.id??null);
 return <ScrollView contentContainerStyle={s.body}>
  <View style={s.head}>
   <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى البرنامج" onPress={onCancel} style={s.back}><Txt style={{color:c.primary}}>→ البرنامج</Txt></Pressable>
   <Txt style={s.muted}>أين نضعه؟</Txt>
   <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>{view.title}</Txt>
   {view.subtitle!==''&&<Txt style={s.muted}>{view.subtitle}</Txt>}
  </View>
  {error&&<Banner tone="danger" text={error}/>}
  {view.infeasible?<Banner text={view.infeasible}/>:
   <View accessibilityRole="radiogroup" style={{gap:10}}>{view.options.map(o=><Option key={o.id} o={o} selected={o.id===selected} onSelect={setSelected}/>)}</View>}
  <Txt style={s.muted}>{view.note}</Txt>
  <View style={s.actions}>
   <Button flex title={busy?'جارٍ الإنشاء…':'اعتمد هذا الموعد'} disabled={!selected||busy||!!view.infeasible} onPress={()=>onApprove(selected)}/>
   <Button flex variant="quiet" title="إلغاء" onPress={onCancel}/>
  </View>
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
