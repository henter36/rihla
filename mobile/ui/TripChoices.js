import React,{useState} from 'react';
import {Pressable,StyleSheet,TextInput,View} from 'react-native';
import {Txt,Banner} from './components';
import {DatePicker} from './Pickers';
const {shortDate}=require('./format.cjs');
const dateLabel=day=>day?shortDate(day)+' '+day.slice(0,4):'اختر';
const {color:c,size}=require('./tokens.cjs');
const {selection,suggestions,changeStart}=require('./destination-choice.cjs');

function Choice({title,label=title,onPress,active=false}){
 return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[s.choice,active&&s.active]}>
  <Txt weight="semibold" style={{color:active?c.onHeader:c.primary}}>{title}</Txt>
 </Pressable>;
}

export function DestinationField({value,onChange}){
 const [stops,setStops]=useState(()=>value.includes('،')?value.split('،').map(x=>x.trim()).filter(Boolean):[]);
 const [draft,setDraft]=useState(stops.length?'':value);
 const [message,setMessage]=useState('');
 function update(list,query,commit){
  const result=selection(list,query);
  setMessage(result.error??'');
  setStops(commit&&!result.error?result.names:list);
  setDraft(commit&&!result.error?'':query);
  // Typing alone is sufficient. Never submit an earlier selection on invalid input.
  onChange(result.value??list.join('، '),Boolean(result.error));
 }
 const add=()=>update(stops,draft,true);
 return <View style={s.gap}>
  <View style={s.row}>
   <TextInput accessibilityLabel="إلى أين؟" placeholder="مدينة أو بلد" value={draft} style={s.input}
    onChangeText={v=>update(stops,v,false)} onSubmitEditing={add} returnKeyType="done"/>
   <Choice title="+ إضافة" label="إضافة وجهة" active onPress={add}/>
  </View>
  {message&&<Banner tone="danger" text={message}/>}
  <View style={[s.row,s.wrap]}>{suggestions(stops,draft).map(name=>
   <Choice key={name} title={name} onPress={()=>update(stops,name,true)}/>)}</View>
  {stops.map((name,i)=><View key={i+name} style={[s.row,s.stop]}>
   <Txt style={s.name}>{i+1} · {name}</Txt>
   <Choice title="حذف" label={'حذف '+name} onPress={()=>update(stops.filter((_,j)=>i!==j),draft,false)}/>
  </View>)}
 </View>;
}

export function TravelDates({when,min,put}){
 const [field,setField]=useState(when.start?'end':'start');
 const start=field==='start';
 const editingStart=when.end&&start;
 function select(day){
  if(!start){put({end:day});setField(null);return}
  put(changeStart(day,when.end));
  setField('end');
 }
 return <View style={s.gap}>
  <View style={[s.row,s.wrap]}>
   <Choice title={'الانطلاق · '+dateLabel(when.start)} active={start} onPress={()=>setField('start')}/>
   <Choice title={'العودة · '+dateLabel(when.end)} active={field==='end'} onPress={()=>setField('end')}/>
  </View>
  {field&&<DatePicker key={field} label={start?'الانطلاق من مدينتك':'العودة إلى مدينتك'}
   min={start?min:when.start||min} value={when[field]??''} onChange={select}/>}
  {editingStart&&<Txt>إذا اخترت انطلاقًا بعد العودة، اختر موعد عودة جديدًا.</Txt>}
  {(when.start||when.end)&&<Choice title="مسح التاريخين" onPress={()=>{put({start:null,end:null});setField('start')}}/>}
 </View>;
}

const s=StyleSheet.create({
 gap:{gap:8},row:{flexDirection:'row-reverse',alignItems:'center',gap:8},wrap:{flexWrap:'wrap'},
 choice:{minHeight:44,paddingHorizontal:12,justifyContent:'center',borderRadius:12,borderWidth:1,borderColor:c.border,backgroundColor:c.surface},
 active:{backgroundColor:c.primary,borderColor:c.primary},
 input:{flex:1,minWidth:0,minHeight:46,textAlign:'right',fontSize:size.md,borderRadius:12,borderWidth:1,borderColor:c.border,paddingHorizontal:10,backgroundColor:c.surface},
 name:{flex:1},stop:{backgroundColor:c.primarySoft,padding:6,borderRadius:12},
});
