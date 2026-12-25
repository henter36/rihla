import React,{useState,useEffect,useRef} from 'react';
import {Linking,View,ScrollView,StyleSheet} from 'react-native';
import {Txt,Button} from './components';
import LocalPhoto from './LocalPhoto';
const {placeArt}=require('./local-art.cjs');
const {modeLabel,localStamp,localText,answerReader,explain,safeLink,canSave}=require('./traveler-answer.cjs');
const {color:c,size,radius}=require('./tokens.cjs');
const basis={published:'منشور',estimate:'تقديري',traveler:'من المسافر',unknown:'غير محسوم'};
const kinds={activity:'نشاط',transport:'انتقال',meal:'وجبة',rest:'راحة',other:'فقرة'};
const join=(...parts)=>parts.filter(Boolean).join(' · ');
const endpoint=p=>join(p?.city,p?.country,p?.zone);
const duration=n=>n===null?'المدة غير محددة':n+' دقيقة';
const span=(a,b)=>[localText(a)||'غير محدد',localText(b)||'غير محدد'].join(' — ');
function Line({children}){
 return children?<Txt style={s.line}>{children}</Txt>:null;
}
function Title({children}){
 return <Txt weight="bold" style={s.title}>{children}</Txt>;
}
function Booking({value}){
 const url=safeLink(value);
 return url?<Txt accessibilityRole="link" style={s.url} onPress={()=>Linking.openURL(url).catch(()=>{})}>رابط الحجز</Txt>:null;
}
function FlightTime({label,value}){
 const {date,clock}=localStamp(value);
 return <View style={s.time}>
  <Txt>{join(label,date||(!clock&&'غير محددة'))}</Txt>
  {clock&&<Txt testID="travel-clock" dir="ltr" style={s.clock} weight="semibold">{clock}</Txt>}
 </View>;
}
function Place({label,item}){
 return item?<Line>{join(label,item.name,item.address,endpoint(item))}</Line>:null;
}
function Details({item,price,required}){
 return <>
  <Line>{item.note}</Line>
  {price?<Txt weight="bold">{join(price.amount+' '+price.currency,price.unit,basis[price.basis],localText(price.observedAt)||'تاريخ الرصد غير معروف')}</Txt>
   :required&&<Line>السعر غير محدد</Line>}
  <Booking value={item.bookingUrl}/>
 </>;
}
function Travel({segment,label}){
 if(!segment)return <Line>{label} · غير محدد</Line>;
 return <>
  <Title>{label}</Title><Line>{span(endpoint(segment.from),endpoint(segment.to))}</Line><Line>{segment.note}</Line>
  {!segment.recommended&&<Line>الخيار المقترح غير محدد</Line>}
  {[segment.recommended,...segment.alternatives].map((o,i)=>o&&<View testID="travel-option" key={o.id} style={s.card}>
   <Title>{join(i?'بديل '+i:'المقترح',modeLabel(o.mode),o.carrier,o.serviceNumber)}</Title>
   <Place label="من" item={o.departurePlace}/><FlightTime label="المغادرة" value={o.departure}/>
   <Place label="إلى" item={o.arrivalPlace}/><FlightTime label="الوصول" value={o.arrival}/>
   <Line>{join(duration(o.durationMinutes),...o.connections)}</Line><Details item={o} price={o.price} required/>
  </View>)}
 </>;
}
function Stay({stay}){
 return <>
  <Title>{join('المبيت',stay.city)}</Title><Line>{span(stay.checkIn,stay.checkOut)}</Line><Line>{stay.note}</Line>
  {!stay.options.length&&<Line>خيار المبيت غير محدد</Line>}
  {stay.options.map(o=><View key={o.id} style={s.card}>
   <Title>{join(o.name,o.recommended?'موصى به':null)}</Title>
   <Line>{join(o.area,o.address)}</Line><Line>الغرفة · {o.room||'غير محددة'}</Line>
   <Details item={o} price={o.pricePerNight} required/>
  </View>)}
 </>;
}
function Entry({entry:e,day,editing}){
 return <View style={e.kind==='transport'?s.leg:s.card}>
  <Txt weight="semibold">{join(kinds[e.kind],span(e.start,e.end),duration(e.durationMinutes))}</Txt>
  <Title>{e.title}</Title>
  {e.kind==='activity'&&<LocalPhoto label={e.place?.name} art={placeArt({city:e.place?.city||day.city,zone:day.zone,place:e.place?.name,address:e.place?.address})}/>}
  <Place item={e.place}/><Place label="من" item={e.from}/><Place label="إلى" item={e.to}/>
  <Line>{e.mode||e.kind==='transport'?modeLabel(e.mode):null}</Line>
  {editing?.choices.filter(choice=>choice.id===e.id).map(choice=><Button key={choice.delta} variant="quiet"
   disabled={editing.busy} title={'غيّر وقت '+e.title+' إلى '+choice.start} onPress={()=>editing.change(choice)}/>)}
  <Line>{e.description}</Line><Details item={e} price={e.price}/>
 </View>;
}
function Days({days,editing}){
 const [index,select]=useState(0);
 const d=days[index];
 if(!d)return <Line>لم يرد جدول يومي</Line>;
 return <>
  <ScrollView horizontal contentContainerStyle={s.tabs}>{days.map((day,i)=><Button key={day.id}
   variant={i===index?'primary':'quiet'} title={join('اليوم '+(i+1),localText(day.date))} onPress={()=>select(i)}/>)}</ScrollView>
  <Title>{join(d.city,localText(d.date)||'التاريخ غير محدد',d.zone)}</Title>
  <Line>{d.note}</Line><Place label="البداية" item={d.startPlace}/>
  {!d.schedule.length&&<Line>اليوم غير مكتمل</Line>}
  {d.schedule.map(e=><Entry editing={editing} key={e.id} entry={e} day={d}/>)}
  <Place label="النهاية" item={d.endPlace}/>
  <Line>المبيت · {d.overnightCity||'غير محدد'}</Line>
  {!!d.optionalIdeas.length&&<Title>أفكار اختيارية</Title>}
  {d.optionalIdeas.map(e=><Entry key={e.id} entry={e} day={d}/>)}
 </>;
}
function Program({model,editing}){
 const {view:v,review}=model;
 const gaps=[...v.unresolved,...review.unresolved.map(f=>explain(v,f))];
 const incomplete=gaps.length||v.question||v.days.some(d=>!d.schedule.length);
 return <>
  <View style={s.hero}><Txt weight="bold" style={s.heading}>{v.overview||'برنامج الرحلة'}</Txt>
   <Txt style={s.light}>{span(v.period?.startDate,v.period?.endDate)}</Txt></View>
  <Line>{v.period?.reason}</Line><Line>{v.question}</Line>
  {!!review.conflicts.length&&<Txt style={s.error}>يتعذر الحفظ · {review.conflicts.map(f=>explain(v,f)).join('، ')}</Txt>}
  {!!incomplete&&<View style={s.warn}><Title>خطة تحتاج استكمالًا</Title>{gaps.map((x,i)=><Line key={i}>{x}</Line>)}</View>}
  <Line>الانطلاق · {endpoint(v.origin)||'غير محدد'}</Line>
  {v.stops.map(stop=><Line key={stop.id}>{join(endpoint(stop),span(stop.arrivalDate,stop.departureDate))}</Line>)}
  <Days days={v.days} editing={editing}/>
  <Travel label="الذهاب" segment={v.outbound}/>
  {v.intercity.map(t=><Travel key={t.id} label="بين المدن" segment={t}/>)}
  {!v.lodging.length&&<Line>المبيت غير محدد</Line>}
  {v.lodging.map(stay=><Stay key={stay.id} stay={stay}/>)}
  <Travel label="العودة" segment={v.return}/><Line>مدينة العودة · {endpoint(v.returnCity)||'غير محددة'}</Line>
  {v.notes.map((note,i)=><Line key={i}>{note}</Line>)}
 </>;
}
export default function TravelerAnswer({source,trip,onSaved,onBack}){
 const [model,setModel]=useState(null),[error,fail]=useState(false),[busy,setBusy]=useState(false);
 const lock=useRef(false);
 useEffect(()=>{
  let live=true;
  answerReader(source).read(trip).then(value=>{if(live)setModel(value)}).catch(()=>{if(live)fail(true)});
  return ()=>{live=false};
 },[source,trip]);
 async function change(choice){
  if(lock.current)return;
  lock.current=true;setBusy(true);
  try{
   const next=await answerReader(source).edit(model,choice);
   setModel(next);lock.current=false;setBusy(false);
  }catch{fail(true)}
 }
 async function save(){
  if(lock.current)return;
  lock.current=true;setBusy(true);
  try{
   const saved=await answerReader(source).save(model);
   onSaved(saved.id,saved.view.stops.map(x=>x.city).join(' — '),true,saved.revision);
  }catch{fail(true)}
 }
 return <ScrollView contentContainerStyle={s.body}>
  {error&&<Txt style={s.error}>تعذر التحقق من النسخة. راجع رحلاتي قبل المحاولة مجددًا.</Txt>}
  {model?.status==='projected'?<View testID="traveler-program" style={s.stack}>
   <Title>{trip?'مسودة محفوظة':'مسودة البرنامج'}</Title><Program model={model} editing={trip&&model.choices?{choices:model.choices,busy,change}:null}/>
   {!trip&&!error&&canSave(model)&&<Button title="احفظ في رحلاتي" disabled={busy} onPress={save}/>}
  </View>:model&&<Txt>تعذر عرض الجدول من الأرشيف. لم يُرسل طلب جديد.</Txt>}
  <Button variant="quiet" title="العودة إلى رحلاتي" disabled={busy&&!error} onPress={onBack}/>
 </ScrollView>;
}
const block={padding:12,borderRadius:radius.card,gap:5};
const s=StyleSheet.create({
 body:{width:'100%',maxWidth:820,alignSelf:'center',padding:16,gap:16,backgroundColor:c.bg},
 stack:{gap:12},tabs:{gap:8},card:{...block,backgroundColor:c.surface},leg:{...block,backgroundColor:c.primarySoft},
 hero:{...block,backgroundColor:c.header},heading:{fontSize:size.xl,color:c.onHeader},light:{color:c.onHeaderMuted},
 title:{fontSize:size.lg,color:c.primary},line:{color:c.text},url:{color:c.primary,textDecorationLine:'underline'},
 warn:{...block,backgroundColor:c.warnBg},error:{color:c.dangerFg},time:{flexDirection:'row-reverse',flexWrap:'wrap',columnGap:10,alignItems:'center'},
 clock:{writingDirection:'ltr',color:c.primary}
});
