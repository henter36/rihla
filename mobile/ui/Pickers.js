// Time and date pickers: tap instead of typing "16:30" or "2026-12-20" (owner decision, 2026-12-08).
import React,{useEffect,useRef,useState} from 'react';
import {Pressable,ScrollView,StyleSheet,View} from 'react-native';
import {Txt} from './components';
const {rangeMark}=require('./range-calendar.cjs');
const pm=require('./picker-model.cjs');
const {fullDate}=require('./format.cjs');
const {color:c,size}=require('./tokens.cjs');

function Chip({label,on,disabled,onPress,a11y}){
 return <Pressable accessibilityRole="radio" accessibilityState={{checked:on,disabled}} aria-checked={on} accessibilityLabel={a11y??label} disabled={disabled} onPress={onPress}
  style={[s.chip,on&&s.on,disabled&&{opacity:.35}]}>
  <Txt weight={on?'semibold':'regular'} style={{color:on?c.primary:c.text,textAlign:'center'}}>{label}</Txt>
 </Pressable>;
}

// value: "HH:MM" or ''. optional adds «بلا وقت» to clear it.
export function TimePicker({label,value,onChange,optional=false,fallbackHour=9}){
 const o=pm.timeOptions(value);
 const scroll=useRef(null),first=useRef(null),[every,setEvery]=useState(false);
 // Open near the chosen hour (or a sensible one) instead of midnight.
 first.current=()=>{const h=o.hour??fallbackHour;scroll.current?.scrollTo?.({x:Math.max(0,(h-2)*52),animated:false})};
 useEffect(()=>first.current(),[]);
 return <View style={s.gap} accessibilityLabel={label}>
  <View style={s.head}><Txt weight="semibold">{label}</Txt><Txt style={{color:value?c.primary:c.muted}}>{value||'لم يُحدد'}</Txt></View>
  <Txt style={s.caption}>الساعة</Txt>
  <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.row} accessibilityRole="radiogroup" accessibilityLabel={`${label}: الساعة`}>
   {o.hours.map(h=><Chip key={h.value} label={h.label} a11y={`الساعة ${h.label}`} on={o.hour===h.value} onPress={()=>onChange(pm.withHour(value,h.value))}/>)}
  </ScrollView>
  <Txt style={s.caption}>الدقائق</Txt>
  <View style={s.wrap} accessibilityRole="radiogroup" accessibilityLabel={`${label}: الدقائق`}>
   {o.minutes.map(m=><Chip key={m.value} label={m.label} a11y={`الدقيقة ${m.label}`} on={o.minute===m.value} onPress={()=>onChange(pm.withMinute(value,m.value,fallbackHour))}/>)}
   <Chip label={every?'إخفاء الدقائق':'دقيقة أخرى'} on={false} onPress={()=>setEvery(x=>!x)}/>
   {optional&&value!==''&&<Chip label="بلا وقت" on={false} onPress={()=>onChange('')}/>}
  </View>
  {every&&<View style={s.wrap} accessibilityRole="radiogroup" accessibilityLabel={`${label}: كل الدقائق`}>
   {pm.ALL_MINUTES.map(m=><Chip key={m.value} label={m.label} a11y={`الدقيقة ${m.label}`} on={o.minute===m.value} onPress={()=>{onChange(pm.withMinute(value,m.value,fallbackHour));setEvery(false)}}/>)}
  </View>}
 </View>;
}

// value: "YYYY-MM-DD"; min: earliest selectable date.
export function DatePicker({label,value,onChange,min='',range,month,setMonth}){
 const [local,setLocal]=useState(()=>pm.startMonth(value,min));
 const at=month??local;
 const v=pm.monthView(at.year,at.month,{value,min});
 const move=d=>(setMonth??setLocal)(x=>pm.shiftMonth(x.year,x.month,d));
 return <View style={s.gap}>
  <View style={s.head}><Txt weight="semibold">{label}</Txt>{!range&&<Txt style={{color:value?c.primary:c.muted}}>{fullDate(value)??'لم يُحدد'}</Txt>}</View>
  <View style={s.nav}>
   <Pressable accessibilityRole="button" accessibilityLabel="الشهر السابق" onPress={()=>move(-1)} style={s.navBtn}><Txt style={{color:c.primary}}>→</Txt></Pressable>
   <Txt weight="semibold" accessibilityLiveRegion="polite">{v.title}</Txt>
   <Pressable accessibilityRole="button" accessibilityLabel="الشهر التالي" onPress={()=>move(1)} style={s.navBtn}><Txt style={{color:c.primary}}>←</Txt></Pressable>
  </View>
  <View style={s.week}>{v.week.map(w=><Txt key={w} style={[s.caption,s.cell]}>{w}</Txt>)}</View>
  {v.weeks.map(wk=><View key={wk.find(Boolean)?.date} style={s.week}>
   {wk.map((d,i)=>{
    const mark=d&&rangeMark(range,d.date);
    return d?<Pressable key={d.date} accessibilityRole="button" accessibilityLabel={d.date} accessibilityState={{selected:!!mark||d.selected,disabled:d.disabled}} disabled={d.disabled} onPress={()=>onChange(d.date)}
     style={[s.cell,s.day,d.selected&&s.on,mark&&s[mark],d.disabled&&{opacity:.3}]}><Txt weight={mark||d.selected?'bold':'regular'} style={{color:mark==='edge'?c.onHeader:c.text,textAlign:'center'}}>{d.day}</Txt></Pressable>
    :<View key={'e'+i} style={s.cell}/>})}
  </View>)}
 </View>;
}

const s=StyleSheet.create({
 gap:{gap:6},head:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center'},
 row:{flexDirection:'row-reverse',gap:6,paddingVertical:2},wrap:{flexDirection:'row-reverse',flexWrap:'wrap',gap:6},
 chip:{minWidth:46,minHeight:44,paddingHorizontal:10,justifyContent:'center',borderRadius:12,borderWidth:1,borderColor:c.border,backgroundColor:c.surface},
 on:{borderColor:c.primary,backgroundColor:c.primarySoft},
 caption:{color:c.muted,fontSize:size.xs+1},
 nav:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center'},navBtn:{minWidth:44,minHeight:44,alignItems:'center',justifyContent:'center'},
 week:{flexDirection:'row-reverse'},cell:{flex:1,textAlign:'center'},
 edge:{backgroundColor:c.primary,borderColor:c.primary},inside:{backgroundColor:c.primarySoft,borderRadius:0},
 day:{minHeight:44,justifyContent:'center',borderRadius:10,borderWidth:1,borderColor:'transparent'},
});
