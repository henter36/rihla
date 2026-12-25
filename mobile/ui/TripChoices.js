import React,{useState} from 'react';
import {Pressable,StyleSheet,TextInput,View} from 'react-native';
import {Txt,Banner} from './components';
import {DatePicker} from './Pickers';
const {chooseDate}=require('./range-calendar.cjs');
const {startMonth}=require('./picker-model.cjs');
const {tripLength,fullDate}=require('./format.cjs');
const dateLabel=day=>fullDate(day)??'اختر';
const {color:c,size}=require('./tokens.cjs');
const {destinationState,suggestions}=require('./destination-choice.cjs');

function Choice({title,label=title,onPress,active=false}){
 return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[s.choice,active&&s.active]}>
  <Txt weight="semibold" style={{color:active?c.onHeader:c.primary}}>{title}</Txt>
 </Pressable>;
}

export function DestinationField({field,onChange}){
 const {stops,draft,error:message}=field;
 const update=(list,query,commit)=>onChange(destinationState(list,query,commit));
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
  {stops.map((name,i)=><View key={JSON.stringify(stops.slice(0,i+1))} style={[s.row,s.stop]}>
   <Txt style={s.name}>{i+1} · {name}</Txt>
   <Choice title="حذف" label={'حذف '+name} onPress={()=>update(stops.filter((_,j)=>i!==j),draft,false)}/>
  </View>)}
 </View>;
}

export function TravelDates({when,min,put}){
 const [field,setField]=useState(when.start&&!when.end?'end':'start');
 const [month,setMonth]=useState(()=>startMonth(when.start||when.end,min));
 function edit(key){
  setField(key);
  setMonth(startMonth(when[key]||when.start||when.end,min));
 }
 function select(date){
  const {change,next}=chooseDate(when,field,date);
  put(change);
  setField(next);
 }
 function clear(){
  put({start:null,end:null});
  setMonth(startMonth(min,min));
  setField('start');
 }
 return <View testID="travel-range" style={s.gap}>
  <View style={[s.row,s.wrap]}>
   <Choice title={'الانطلاق · '+dateLabel(when.start)} active={field==='start'} onPress={()=>edit('start')}/>
   <Choice title={'العودة · '+dateLabel(when.end)} active={field==='end'} onPress={()=>edit('end')}/>
  </View>
  <Txt weight="bold" accessibilityLiveRegion="polite">{tripLength(when.start,when.end)??'الفترة مرنة'}</Txt>
  <DatePicker label={field==='end'?'اختر يوم العودة':field?'اختر يوم الانطلاق':'اختر بداية جديدة أو عدّل أحد التاريخين'}
   min={min} value={when[field]??''} range={when} month={month} setMonth={setMonth} onChange={select}/>
  {(when.start||when.end)&&<Choice title="مسح التاريخين" onPress={clear}/>}
 </View>;
}

const s=StyleSheet.create({
 gap:{gap:8},row:{flexDirection:'row-reverse',alignItems:'center',gap:8},wrap:{flexWrap:'wrap'},
 choice:{minHeight:44,paddingHorizontal:12,justifyContent:'center',borderRadius:12,borderWidth:1,borderColor:c.border,backgroundColor:c.surface},
 active:{backgroundColor:c.primary,borderColor:c.primary},
 input:{flex:1,minWidth:0,minHeight:46,textAlign:'right',fontSize:size.md,borderRadius:12,borderWidth:1,borderColor:c.border,paddingHorizontal:10,backgroundColor:c.surface},
 name:{flex:1},stop:{backgroundColor:c.primarySoft,padding:6,borderRadius:12},
});
