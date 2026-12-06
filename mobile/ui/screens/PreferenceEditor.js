// Edit one travel preference (issue #73). Changes apply to new programs only.
import React,{useState} from 'react';
import {Pressable,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import {Banner,Button,Txt} from '../components';
const {color:c,space,size,radius}=require('../tokens.cjs');

function Choice({options,value,onChange}){
 return <View style={s.list} accessibilityRole="radiogroup">
  {options.map(o=>{const on=o.value===value;return <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{checked:on}} aria-checked={on} onPress={()=>onChange(o.value)} style={[s.option,on&&s.optionOn]}>
   <View style={[s.dot,on&&s.dotOn]}/>
   <View style={{flex:1}}><Txt weight="semibold">{o.label}</Txt>{o.sub&&<Txt style={s.muted}>{o.sub}</Txt>}</View>
  </Pressable>})}
  <Pressable accessibilityRole="radio" accessibilityState={{checked:value==null}} aria-checked={value==null} onPress={()=>onChange(null)} style={[s.option,value==null&&s.optionOn]}>
   <View style={[s.dot,value==null&&s.dotOn]}/><Txt>بلا تفضيل</Txt>
  </Pressable>
 </View>;
}

export function Stepper({label,value,min,max,step=1,unit,format,onChange}){
 const v=value??min;
 let shown='—';
 if(value!=null)shown=format?format(v):[v,unit].filter(Boolean).join(' ');
 return <View style={s.stepper}>
  <Txt weight="semibold" style={{flex:1}}>{label}</Txt>
  <Pressable accessibilityRole="button" accessibilityLabel={`إنقاص ${label}`} disabled={v<=min} onPress={()=>onChange(Math.max(min,v-step))} style={[s.stepBtn,v<=min&&{opacity:.4}]}><Txt weight="bold" style={s.stepText}>−</Txt></Pressable>
  <Txt weight="bold" style={s.stepValue} accessibilityLiveRegion="polite">{shown}</Txt>
  <Pressable accessibilityRole="button" accessibilityLabel={`زيادة ${label}`} disabled={v>=max} onPress={()=>onChange(Math.min(max,v+step))} style={[s.stepBtn,v>=max&&{opacity:.4}]}><Txt weight="bold" style={s.stepText}>+</Txt></Pressable>
 </View>;
}

function Multi({options,value,onChange}){
 const set=new Set(value??[]);
 return <View style={s.chips}>{options.map(o=>{const on=set.has(o.value);return <Pressable key={o.value} accessibilityRole="checkbox" accessibilityState={{checked:on}} aria-checked={on}
  onPress={()=>onChange(on?[...set].filter(v=>v!==o.value):[...set,o.value])} style={[s.chip,on&&s.chipOn]}><Txt weight={on?'semibold':'regular'} style={on&&{color:c.onHeader}}>{o.label}</Txt></Pressable>})}</View>;
}

function Home({value,onChange}){
 const v=value??{city:'',airport:null,hasCar:null};
 const set=(k,x)=>onChange({...v,[k]:x});
 return <View style={s.card}>
  <Txt weight="semibold">المدينة</Txt>
  <TextInput accessibilityLabel="المدينة" placeholder="مثال: الرياض" value={v.city} onChangeText={x=>set('city',x)} style={s.input}/>
  <Txt weight="semibold">المطار المفضل (اختياري)</Txt>
  <TextInput accessibilityLabel="رمز المطار" placeholder="RUH" autoCapitalize="characters" maxLength={3} value={v.airport??''} onChangeText={x=>set('airport',x)} style={s.input}/>
  <Pressable accessibilityRole="checkbox" accessibilityState={{checked:v.hasCar===true}} aria-checked={v.hasCar===true} onPress={()=>set('hasCar',v.hasCar!==true)} style={[s.option,v.hasCar===true&&s.optionOn]}>
   <Txt>{v.hasCar===true?'☑':'☐'} لديّ سيارة؛ اقترح القيادة حين تكون معقولة</Txt>
  </Pressable>
  <Button variant="quiet" title="امسح المدينة" onPress={()=>onChange(null)}/>
 </View>;
}

export default function PreferenceEditor({editor,value,onSave,onCancel,saving,error}){
 const [draft,setDraft]=useState(value);
 const changed=JSON.stringify(draft)!==JSON.stringify(value);
 return <ScrollView contentContainerStyle={s.body}>
  <View style={s.head}>
   <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى حسابي" onPress={onCancel} style={s.back}><Txt style={{color:c.primary}}>→ حسابي</Txt></Pressable>
   <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>{editor.title}</Txt>
   <Txt style={s.muted}>{editor.hint}</Txt>
  </View>
  {error&&<Banner tone="danger" text={error}/>}
  {editor.kind==='choice'&&<Choice options={editor.options} value={draft} onChange={setDraft}/>}
  {editor.kind==='number'&&<View style={s.card}>
   <Stepper label="الحد" value={draft} min={editor.min} max={editor.max} step={editor.step} unit="كم" onChange={setDraft}/>
   <Button variant="quiet" title="بلا حد محدد" onPress={()=>setDraft(null)}/>
  </View>}
  {editor.kind==='party'&&<View style={s.card}>
   <Stepper label="بالغون" value={draft?.adults??null} min={1} max={20} onChange={n=>setDraft(d=>({adults:n,children:d?.children??0}))}/>
   <Stepper label="أطفال" value={draft?.children??null} min={0} max={20} onChange={n=>setDraft(d=>({adults:d?.adults??1,children:n}))}/>
   <Button variant="quiet" title="بلا تفضيل" onPress={()=>setDraft(null)}/>
  </View>}
  {editor.kind==='multi'&&<Multi options={editor.options} value={draft} onChange={setDraft}/>}
  {editor.kind==='home'&&<Home value={draft} onChange={setDraft}/>}
  <Banner tone="info" text="يُطبّق على البرامج الجديدة فقط؛ لا يغيّر رحلة قائمة دون اقتراح تعتمده."/>
  <View style={s.actions}>
   <Button flex title={saving?'جارٍ الحفظ…':'حفظ'} disabled={!changed||saving} onPress={()=>onSave(draft)}/>
   <Button flex variant="quiet" title="إلغاء" onPress={onCancel}/>
  </View>
 </ScrollView>;
}
const s=StyleSheet.create({
 input:{minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
 body:{padding:space.lg,gap:space.md,paddingBottom:120},
 head:{gap:4},back:{minHeight:44,justifyContent:'center',alignSelf:'flex-end'},
 muted:{color:c.muted,fontSize:size.sm},
 list:{gap:8},
 option:{minHeight:56,flexDirection:'row-reverse',alignItems:'center',gap:12,backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:radius.card,paddingHorizontal:14},
 optionOn:{borderColor:c.primary,borderWidth:2},
 dot:{width:20,height:20,borderRadius:10,borderWidth:2,borderColor:c.muted},dotOn:{borderColor:c.primary,backgroundColor:c.primary},
 card:{backgroundColor:c.surface,borderWidth:1,borderColor:c.border,borderRadius:radius.card,padding:14,gap:12},
 stepper:{flexDirection:'row-reverse',alignItems:'center',gap:10,minHeight:48},
 stepBtn:{width:44,height:44,borderRadius:22,borderWidth:1,borderColor:c.primary,alignItems:'center',justifyContent:'center'},
 stepText:{color:c.primary,fontSize:20,textAlign:'center'},
 stepValue:{minWidth:64,textAlign:'center',fontSize:size.lg},
 chips:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},
 chip:{minHeight:44,paddingHorizontal:14,borderRadius:22,borderWidth:1,borderColor:c.border,backgroundColor:c.surface,justifyContent:'center'},
 chipOn:{backgroundColor:c.primary,borderColor:c.primary},
 actions:{flexDirection:'row-reverse',gap:8},
});
