// Shared by EditFlow (#35/#16) and RunningLate (#35): explicit place choice from search
// results (no name matching) and an accessible radio group.
import React,{useState} from 'react';
import {Pressable,StyleSheet,TextInput,View} from 'react-native';
import {Banner,Button,Txt} from './components';
const places=require('../place-selection.cjs');
const {color:c,size}=require('./tokens.cjs');

export function Radio({options,value,onChange,label}){
 return <View style={s.radios} accessibilityRole="radiogroup" accessibilityLabel={label}>
  {options.map(o=>{const on=o.value===value;return <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{checked:on}} aria-checked={on} onPress={()=>onChange(o.value)} style={[s.radio,on&&s.radioOn]}>
   <Txt weight={on?'semibold':'regular'} style={{color:on?c.primary:c.text,textAlign:'center'}}>{o.label}</Txt></Pressable>})}
 </View>;
}

export function StopSearch({label,locality,search,onPick}){
 const [name,setName]=useState(label),[city,setCity]=useState(locality??''),[found,setFound]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const run=()=>{
  let query;
  try{query=places.placeQuery(name,city)}catch(e){setError(e.message);return}
  setBusy(true);setError('');setFound(null);
  search(query).then(r=>setFound(places.candidates(r))).catch(e=>setError(e.message||'تعذر البحث')).finally(()=>setBusy(false));
 };
 const pick=p=>{
  try{onPick(places.selectPlace(found,p.placeId),p.name,p.address)}catch(e){setError(e.message);setFound(null)}
 };
 return <View style={s.search}>
  <TextInput accessibilityLabel="اسم المكان" placeholder="اسم المكان أو أقرب معلم" value={name} onChangeText={setName} style={s.input}/>
  <TextInput accessibilityLabel="المدينة والدولة" placeholder="المدينة والدولة" value={city} onChangeText={setCity} style={s.input}/>
  <Button variant="outline" title={busy?'جارٍ البحث…':'ابحث'} disabled={busy} onPress={run}/>
  {error!==''&&<Banner tone="danger" text={error}/>}
  {found?.places.length===0&&<Txt style={s.muted}>لا نتائج؛ غيّر الاسم أو المدينة.</Txt>}
  {found?.places.map(p=><Pressable key={p.placeId} accessibilityRole="button" accessibilityLabel={`اختر ${p.name}`} onPress={()=>pick(p)} style={s.result}>
   <Txt weight="semibold">{p.name}</Txt>{p.address&&<Txt style={s.caption}>{p.address}</Txt>}
  </Pressable>)}
 </View>;
}

// One tap to search every stop that still needs a place (one search per label), then one
// explicit «أؤكد» for the shown top results. Nothing is confirmed without that tap.
export function BulkSuggest({stops,locality,search,onConfirm}){
 const labels=[...new Set(stops.map(st=>st.label))];
 const [found,setFound]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const run=async()=>{
  setBusy(true);setError('');
  const out=[];
  for(const label of labels){
   try{
    const r=places.candidates(await search(places.placeQuery(label,locality)));
    const top=r.places[0];
    out.push(top?{label,result:r,place:top}:{label,place:null});
   }catch(e){out.push({label,place:null,error:e.message})}
  }
  setFound(out);setBusy(false);
 };
 const confirm=()=>{
  try{
   const picks=found.filter(x=>x.place).map(x=>({label:x.label,pick:places.selectPlace(x.result,x.place.placeId),name:x.place.name}));
   onConfirm(picks);setFound(null);
  }catch(e){setError(e.message);setFound(null)}
 };
 if(!locality||labels.length<2)return null;
 return <View style={s.search}>
  {!found&&<Button variant="outline" title={busy?'جارٍ البحث…':`اقترح أماكن لـ${labels.length} محطات بالبحث`} disabled={busy} accessibilityHint="يبحث عن كل محطة ويعرض أول نتيجة لتؤكدها بنفسك" onPress={run}/>}
  {error!==''&&<Banner tone="danger" text={error}/>}
  {found&&<>
   <Txt weight="semibold">راجع الاقتراحات قبل التأكيد</Txt>
   {found.map(x=><View key={x.label} style={s.result}>
    <Txt style={s.caption}>{x.label}</Txt>
    {x.place?<><Txt weight="semibold">{x.place.name}</Txt>{x.place.address&&<Txt style={s.caption}>{x.place.address}</Txt>}</>:<Txt style={s.muted}>لا نتيجة؛ حدده يدويًا.</Txt>}
   </View>)}
   <Button title="أؤكد هذه الأماكن" disabled={!found.some(x=>x.place)} onPress={confirm}/>
   <Button variant="quiet" title="لا، سأحددها واحدًا واحدًا" onPress={()=>setFound(null)}/>
  </>}
 </View>;
}

const s=StyleSheet.create({
 radios:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},
 radio:{minHeight:44,paddingHorizontal:14,justifyContent:'center',borderRadius:12,borderWidth:1,borderColor:c.border,backgroundColor:c.surface},
 radioOn:{borderColor:c.primary,backgroundColor:c.primarySoft},
 search:{gap:8,padding:10,borderRadius:12,backgroundColor:c.bg},
 input:{minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
 result:{minHeight:44,padding:10,borderRadius:10,borderWidth:1,borderColor:c.border,backgroundColor:c.surface,gap:2},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
});
