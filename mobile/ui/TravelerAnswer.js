import React,{useState,useEffect,useRef} from 'react';
import {Linking,View,ScrollView,StyleSheet} from 'react-native';
import {Txt,Button} from './components';
import VisitCover from './VisitCover';
const {answerReader,explain,safeLink,canSave}=require('./traveler-answer.cjs');
const {color:c,size,radius}=require('./tokens.cjs');
const basis={published:'منشور',estimate:'تقديري',traveler:'من المسافر',unknown:'غير محسوم'};
const kinds={activity:'نشاط',transport:'انتقال',meal:'وجبة',rest:'راحة',other:'فقرة'};
const join=(...parts)=>parts.filter(Boolean).join(' · ');
const endpoint=p=>join(p?.city,p?.country,p?.zone);
const duration=n=>n===null?'المدة غير محددة':n+' دقيقة';
const span=(a,b)=>[a||'غير محدد',b||'غير محدد'].join(' — ');
function Line({children}){
 return children?<Txt style={s.line}>{children}</Txt>:null;
}
function Title({children}){
 return <Txt weight="bold" style={s.title}>{children}</Txt>;
}
function Link({value}){
 const url=safeLink(value);
 return url?<Txt accessibilityRole="link" style={s.url} onPress={()=>Linking.openURL(url).catch(()=>{})}>{url}</Txt>:<Line>{value}</Line>;
}
function Evidence({items}){
 return items.map((e,i)=><View key={i} style={s.evidence}>
  <Txt weight="semibold">{join(e.claim,basis[e.basis],e.observedAt)}</Txt>
  <Line>{e.excerpt}</Line><Link value={e.url}/>
 </View>);
}
function Place({label,item}){
 return item?<><Line>{join(label,item.name,item.address,endpoint(item))}</Line><Evidence items={item.evidence}/></>:null;
}
function Details({item,price,required}){
 return <>
  <Line>{item.note}</Line>
  {price?<><Txt weight="bold">{join(price.amount+' '+price.currency,price.unit,basis[price.basis],price.observedAt||'تاريخ الرصد غير معروف')}</Txt>
   <Evidence items={price.evidence}/></>:required&&<Line>السعر غير محدد</Line>}
  <Link value={item.bookingUrl}/><Evidence items={item.evidence}/>
 </>;
}
function Travel({segment,label}){
 if(!segment)return <Line>{label} · غير محدد</Line>;
 return <>
  <Title>{label}</Title><Line>{span(endpoint(segment.from),endpoint(segment.to))}</Line><Line>{segment.note}</Line>
  {!segment.recommended&&<Line>الخيار المقترح غير محدد</Line>}
  {[segment.recommended,...segment.alternatives].map((o,i)=>o&&<View key={o.id} style={s.card}>
   <Title>{join(i?'بديل '+i:'المقترح',o.mode||'وسيلة التنقل غير محددة',o.carrier,o.serviceNumber)}</Title>
   <Place label="من" item={o.departurePlace}/><Line>المغادرة · {o.departure||'غير محددة'}</Line>
   <Place label="إلى" item={o.arrivalPlace}/><Line>الوصول · {o.arrival||'غير محدد'}</Line>
   <Line>{join(duration(o.durationMinutes),...o.connections)}</Line><Details item={o} price={o.price} required/>
  </View>)}
 </>;
}
function Stay({stay}){
 return <>
  <Title>{join('المبيت',stay.city)}</Title><Line>{span(stay.checkIn,stay.checkOut)}</Line><Line>{stay.note}</Line>
  {!stay.options.length&&<Line>خيار المبيت غير محدد</Line>}
  {stay.options.map(o=><View key={o.id} style={s.card}>
   <VisitCover media={{groupId:stay.id,optionId:o.id,city:stay.city,title:o.name}}/>
   <Title>{join(o.name,o.recommended?'موصى به':null)}</Title>
   <Line>{join(o.area,o.address)}</Line><Line>الغرفة · {o.room||'غير محددة'}</Line>
   <Details item={o} price={o.pricePerNight} required/>
  </View>)}
 </>;
}
function Entry({entry:e,city,editing}){
 return <View style={e.kind==='transport'?s.leg:s.card}>
  <Txt weight="semibold">{join(kinds[e.kind],span(e.start,e.end),duration(e.durationMinutes))}</Txt>
  <Title>{e.title}</Title>
  {e.kind==='activity'&&<VisitCover media={{city,place:e.place?.name,title:e.title,activityId:e.id}}/>}
  <Place item={e.place}/><Place label="من" item={e.from}/><Place label="إلى" item={e.to}/>
  <Line>{e.mode||(e.kind==='transport'?'وسيلة التنقل غير محددة':null)}</Line>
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
   variant={i===index?'primary':'quiet'} title={join('اليوم '+(i+1),day.date)} onPress={()=>select(i)}/>)}</ScrollView>
  <Title>{join(d.city,d.date||'التاريخ غير محدد',d.zone)}</Title>
  <Line>{d.note}</Line><Place label="البداية" item={d.startPlace}/>
  {!d.schedule.length&&<Line>اليوم غير مكتمل</Line>}
  {d.schedule.map(e=><Entry editing={editing} key={e.id} entry={e} city={d.city}/>)}
  <Place label="النهاية" item={d.endPlace}/>
  <Line>المبيت · {d.overnightCity||'غير محدد'}</Line>
  {!!d.optionalIdeas.length&&<Title>أفكار اختيارية</Title>}
  {d.optionalIdeas.map(e=><Entry key={e.id} entry={e} city={d.city}/>)}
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
const block={padding:16,borderRadius:radius.card,gap:8};
const s=StyleSheet.create({
 body:{width:'100%',maxWidth:820,alignSelf:'center',padding:16,gap:16,backgroundColor:c.bg},
 stack:{gap:12},tabs:{gap:8},card:{...block,backgroundColor:c.surface},leg:{...block,backgroundColor:c.primarySoft},
 hero:{...block,backgroundColor:c.header},heading:{fontSize:size.xl,color:c.onHeader},light:{color:c.onHeaderMuted},
 title:{fontSize:size.lg,color:c.primary},line:{color:c.text},url:{color:c.primary,textDecorationLine:'underline'},
 warn:{...block,backgroundColor:c.warnBg},error:{color:c.dangerFg},evidence:{borderStartWidth:3,borderColor:c.accent,paddingStart:10}
});
