import React,{useState,useEffect,useRef} from 'react';
import {Linking,Pressable,View,ScrollView,StyleSheet} from 'react-native';
import {Txt,Button} from './components';
import {Costs,Option} from './AnswerOptions';
import DayRouteMap from './DayRouteMap';
import DateConversion from './DateConversion';
import ActivityActions from './ActivityActions';
import VisitCover,{VisitMediaProvider} from './VisitCover';
const {copy,timeChangeLabel}=require('./answer-copy.cjs');
const {modeLabel,localStamp,localText,answerReader,explain,safeLink,canSave}=require('./traveler-answer.cjs');
const {color:c,size,radius}=require('./tokens.cjs');
const {elapsed,hasTimingGap,travelTimingGap}=require('./answer-options.cjs');
const {durationLabel,previewMessage}=require('./answer-feedback.cjs');
const basis={published:'منشور',estimate:'تقديري',traveler:'من المسافر',unknown:'غير محسوم'};
const kinds={activity:'نشاط',transport:'انتقال',meal:'وجبة',rest:'راحة',other:'فقرة'};
const join=(...parts)=>parts.filter(Boolean).join(' · ');
const endpoint=p=>join(p?.city,p?.country);
function timing(e){
 if(!e.start&&!e.end&&e.durationMinutes==null)return 'التوقيت غير محدد';
 const range=span(e.start,e.end);
 // Keep the two clock values together in chronological order inside RTL text.
 const complete=e.start&&e.end;
 const clock=complete?'\u2066'+range+'\u2069':range;
 if(complete&&e.kind==='activity'&&e.durationMinutes==null)return clock;
 return join(clock,durationLabel(e.durationMinutes,modeLabel(e.mode)));
}
const span=(a,b)=>[localText(a)||'غير محدد',localText(b)||'غير محدد'].join(' — ');
// Inline attribution remains in the surrounding narrative. Cards keep only
// the readable wording and their separate booking action.
const InCard=React.createContext(false);
function Card({children,...props}){
 return <InCard.Provider value={true}><View {...props}>{children}</View></InCard.Provider>;
}
function Readable({children}){
 const inCard=React.useContext(InCard);
 if(typeof children!=='string')return React.Children.map(children,item=>typeof item==='string'?<Readable>{item}</Readable>:item);
 const {text,sources}=copy(children);
 if(inCard)return text;
 return <>{text}{sources.map((href,i)=><Txt key={href} testID="inline-source" accessibilityRole="link" style={s.url}
  onPress={()=>Linking.openURL(href).catch(()=>{})}>{sources.length===1?'  المصدر':'  ['+(i+1)+']'}</Txt>)}</>;
}
function Line({children}){
 return children?<Txt style={s.line}><Readable>{children}</Readable></Txt>:null;
}
function Title({children}){
 return <Txt weight="bold" style={s.title}><Readable>{children}</Readable></Txt>;
}
function Booking({value}){
 const url=safeLink(value);
 return url?<Txt testID="booking-link" accessibilityRole="link" style={s.url} onPress={()=>Linking.openURL(url).catch(()=>{})}>رابط الحجز</Txt>:null;
}
function FlightTime({label,value}){
 const {date,clock}=localStamp(value);
 return <View style={s.time}>
  <Txt>{join(label,date||(!clock&&'غير محددة'))}</Txt>
  {clock&&<Txt testID="travel-clock" dir="ltr" style={s.clock} weight="semibold">{clock}</Txt>}
 </View>;
}
function Place({label,item,title}){
 if(!item)return null;
 const parts=[...new Set([item.name,item.address,item.city,item.country])].filter(value=>value&&value!==title);
 return parts.length?<Line>{join(label,...parts)}</Line>:null;
}
function TransferEnds({from,to}){
 if(!from&&!to)return null;
 return <>
  {from?<Place label="من" item={from}/>:<Line>من · غير محدد</Line>}
  {to?<Place label="إلى" item={to}/>:<Line>إلى · غير محدد</Line>}
 </>;
}
function Details({item,price,required}){
 return <>
  <Line>{item.note}</Line>
  {price?<Txt testID="listed-price" weight="bold">{join(price.amount+' '+price.currency,price.unit,basis[price.basis],localText(price.observedAt)||'تاريخ الرصد غير معروف')}</Txt>
   :required&&<Line>السعر غير محدد</Line>}
  <Booking value={item.bookingUrl}/>
 </>;
}
function TimingNote(){
 return <Txt testID="timing-note" style={s.timingNote} weight="semibold">التوقيت غير محسوم · تحقّق منه قبل الاعتماد عليه</Txt>;
}
function Travel({segment,label,controls}){
 if(!segment)return <Line>{label} · غير محدد</Line>;
 return <>
  <Title>{label}</Title><Line>{span(endpoint(segment.from),endpoint(segment.to))}</Line><Line>{segment.note}</Line>
  {!segment.recommended&&<Line>الخيار المقترح غير محدد</Line>}
  {[segment.recommended,...segment.alternatives].map((o,i)=>o&&<Card testID="travel-option" key={o.id} style={s.card}>
   <Title>{join(i?'بديل '+i:'المقترح',modeLabel(o.mode),o.carrier,o.serviceNumber)}</Title>
   {travelTimingGap(segment,o,controls.warnings)&&<TimingNote/>}
   <Place label="من" item={o.departurePlace}/><FlightTime label="المغادرة" value={o.departure}/>
   <Place label="إلى" item={o.arrivalPlace}/><FlightTime label="الوصول" value={o.arrival}/>
   <Line>{join(durationLabel(elapsed(o),modeLabel(o.mode)),...o.connections)}</Line><Details item={o} price={o.price} required/>
   <Option group={segment} option={o} controls={controls} kind="select_travel"/>
  </Card>)}
 </>;
}
function Stay({stay,controls}){
 return <>
  <Title>{join('المبيت',stay.city)}</Title><Line>{span(stay.checkIn,stay.checkOut)}</Line><Line>{stay.note}</Line>
  {!stay.options.length&&<Line>خيار المبيت غير محدد</Line>}
  {stay.options.map(o=><Card testID="lodging-option" key={o.id} style={s.card}>
   <Title>{join(o.name,o.recommended?'موصى به':null)}</Title>
   <VisitCover compact media={{groupId:stay.id,optionId:o.id,title:copy(o.name).text}}/>
   <Line>{join(o.area,o.address!==o.area&&o.address)}</Line><Line>الغرفة · {o.room||'غير محددة'}</Line>
   <Details item={o} price={o.pricePerNight} required/>
   <Option group={stay} option={o} controls={controls} kind="select_lodging"/>
  </Card>)}
 </>;
}
function Entry({entry:e,day,editing,controls,testID,mediaId=e.id}){
 const note=hasTimingGap(controls?.warnings,e.id,'ENTRY_TIMING_UNRESOLVED')&&<TimingNote/>;
 if(e.kind==='transport')return <Card testID={testID} style={s.leg}>
  <Line>{join(modeLabel(e.mode),e.title)}</Line>
  {note}
  <Line>{timing(e)}</Line>
  <TransferEnds from={e.from} to={e.to}/>
  <Place item={e.place} title={e.title}/>
  <Line>{e.description}</Line><Details item={e} price={e.price}/>
 </Card>;
 return <Card testID={testID} style={s.card}>
  {note}
  <Txt weight="semibold">{join(kinds[e.kind],timing(e))}</Txt>
  <Title>{e.title}</Title>
  {(e.kind==='activity'||e.kind==='meal')&&<VisitCover compact media={{dayId:day.id,visitId:mediaId,
   title:copy(e.title).text,city:e.place?.city||day.city,zone:day.zone,place:e.place?.name,address:e.place?.address}}/>}
  <Place item={e.place} title={e.title}/><Place label="من" item={e.from}/><Place label="إلى" item={e.to}/>
  <Line>{e.mode?modeLabel(e.mode):null}</Line>
  {editing?.choices.filter(choice=>choice.id===e.id).map(choice=><Button key={choice.delta} variant="quiet"
   disabled={editing.busy} title={timeChangeLabel(e.title,choice.start)} onPress={()=>editing.change(choice)}/>)}
  <Line>{e.description}</Line><Details item={e} price={e.price}/>
  {controls&&e.kind==='activity'&&<ActivityActions controls={controls} day={day} entry={e}
   renderEntry={entry=><Entry entry={entry} day={day} mediaId={entry.replacementOptionId}/>}/>}
 </Card>;
}
function Days({days,editing,index,select,controls}){
 const d=days[index];
 if(!days.length)return <Line>لم يرد جدول يومي</Line>;
 if(!d)return <>
  <Title>برنامج الأيام</Title>
  {days.map((day,i)=><Pressable accessibilityRole="button" accessibilityLabel={'عرض اليوم '+(i+1)}
   key={day.id} style={s.overview} onPress={()=>select(i)}>
   <Txt weight="bold" style={s.day}>{join('اليوم '+(i+1),localText(day.date),day.city)}  ‹</Txt>
   <Txt numberOfLines={2}><InCard.Provider value={true}><Readable>{day.schedule.filter(e=>e.kind==='activity').map(e=>e.title).join(' · ')||day.schedule[0]?.title||'اليوم غير مكتمل'}</Readable></InCard.Provider></Txt>
  </Pressable>)}
 </>;
 return <>
  <Button variant="quiet" title="ملخص الأيام" onPress={()=>select(null)}/>
  <ScrollView horizontal contentContainerStyle={s.tabs}>{days.map((day,i)=><Button key={day.id}
   variant={i===index?'primary':'quiet'} title={join('اليوم '+(i+1),localText(day.date))} onPress={()=>select(i)}/>)}</ScrollView>
  <Title>{join(d.city,localText(d.date)||'التاريخ غير محدد')}</Title>
  <DayRouteMap key={d.id} day={d}/>
  <Line>{d.note}</Line><Place label="البداية" item={d.startPlace}/>
  {!d.schedule.length&&<Line>اليوم غير مكتمل</Line>}
  {d.schedule.map(e=><Entry testID="schedule-entry" controls={controls} editing={editing} key={e.id} entry={e} day={d}/>)}
  <Place label="النهاية" item={d.endPlace}/>
  <Line>المبيت · {d.overnightCity||'غير محدد'}</Line>
  {!!d.optionalIdeas.length&&<Title>أفكار اختيارية</Title>}
  {d.optionalIdeas.map(e=><Entry testID="optional-idea" key={e.id} entry={e} day={d}/>)}
 </>;
}
function Lines({values}){
 const counts=new Map();
 return values.map(value=>{
  const occurrence=counts.get(value)??0;
  counts.set(value,occurrence+1);
  return <Line key={occurrence+'-'+value}>{value}</Line>;
 });
}
function Program({model,editing,controls}){
 const [index,setIndex]=useState(null);
 const {view:v,review}=model;
 const gaps=[...v.unresolved,...review.unresolved.map(f=>explain(v,f))];
 const incomplete=gaps.length||v.question||!v.days.length||v.days.some(d=>!d.schedule.length);
 return <>
  <View style={s.hero}><Txt weight="bold" style={s.heading}><Readable>{v.overview||'برنامج الرحلة'}</Readable></Txt>
   <Txt style={s.light}>{v.period?.startDate||v.period?.endDate?span(v.period.startDate,v.period.endDate):'تواريخ السفر غير محددة'}</Txt>
   {model.proposedDates&&<Txt style={s.light} testID="proposed-dates">فترة مقترحة · حفظ البرنامج لا يثبّت تواريخ السفر</Txt>}</View>
  <Costs view={v} summary={v.costSummary}/>
  <Line>{v.period?.reason}</Line><Line>{v.question}</Line>
  {!!review.conflicts.length&&<Txt style={s.error}>يتعذر الحفظ · <Readable>{review.conflicts.map(f=>explain(v,f)).join('، ')}</Readable></Txt>}
  {!!incomplete&&<View style={s.warn}><Title>خطة تحتاج استكمالًا</Title><Lines values={gaps}/></View>}
  <Line>الانطلاق · {endpoint(v.origin)||'غير محدد'}</Line>
  {v.stops.map(stop=><Line key={stop.id}>{join(endpoint(stop),span(stop.arrivalDate,stop.departureDate))}</Line>)}
  <Days controls={controls} days={v.days} editing={editing} index={index} select={next=>{
   if(controls.busy)return;
   controls.cancel();setIndex(next);
  }}/>
  {index===null&&<>
  <Travel controls={controls} label="الذهاب" segment={v.outbound}/>
  {v.intercity.map(t=><Travel controls={controls} key={t.id} label="بين المدن" segment={t}/>)}
  {!v.lodging.length&&<Line>المبيت غير محدد</Line>}
  {v.lodging.map(stay=><Stay controls={controls} key={stay.id} stay={stay}/>)}
  <Travel controls={controls} label="العودة" segment={v.return}/><Line>مدينة العودة · {endpoint(v.returnCity)||'غير محددة'}</Line>
  </>}
  <Lines values={v.notes}/>
 </>;
}
function savedNotice({kind,activityId,optionId}){
 // The removed card no longer exists to host its confirmation.
 if(kind==='remove_activity')return {removed:true,text:'حُذفت الزيارة من البرنامج. راجع التنقلات المتبقية.'};
 return {id:activityId||optionId,text:activityId?'حُفظ تعديل الزيارة.':'حُفظ الاختيار دون حجز.'};
}
function draftTitle(model){
 return model.readOnly?'المسودة الأصلية قبل اعتماد التواريخ':'مسودة البرنامج';
}
export default function TravelerAnswer({source,trip,onSaved,onBack,onBegin}){
 const [model,setModel]=useState(null),[error,setError]=useState(false),[busy,setBusy]=useState(false);
 const [dates,setDates]=useState(false);
 const [readFailed,setReadFailed]=useState(false);
 const [attempt,setAttempt]=useState(0);
 const lock=useRef(false);
 const [pending,setPending]=useState(null),[notice,setNotice]=useState(null);
 async function preview(kind,target,id){
  if(lock.current||pending)return;
  lock.current=true;setBusy(true);setNotice(null);
  try{setPending(await answerReader(source).options.preview(model,kind,target,id))}
  catch(error){
   const text=previewMessage(error,kind,model.view);
   setNotice({id,text});
  }
  finally{lock.current=false;setBusy(false)}
 }
 async function reviewActivity(id,optionId){
  if(lock.current||pending)return;
  lock.current=true;setBusy(true);setNotice(null);
  try{setPending(await answerReader(source).activities.preview(model,id,optionId))}
  catch(error){
   const text=previewMessage(error,optionId?'replace_activity':'remove_activity',model.view,id,optionId);
   setNotice({id,text});
  }finally{lock.current=false;setBusy(false)}
 }
 const checking=useRef(false);
 const [retrying,setRetrying]=useState(false);
 async function commit(send,accept){
  if(lock.current)return;
  lock.current=true;setBusy(true);setNotice(null);
  let read;
  const reader=answerReader(source,check=>{read=check});
  try{
   accept(await send(reader));
   if(trip){lock.current=false;setBusy(false)}
  }catch{setError({read,accept})}
  finally{setPending(null)}
 }
 async function recheck(){
  if(checking.current||!error?.read)return;
  checking.current=true;setRetrying(true);
  try{
   error.accept(await error.read());
   setError(false);
   if(trip){lock.current=false;setBusy(false)}
  }catch{setError({...error,failed:true})}
  finally{checking.current=false;setRetrying(false)}
 }
 function approve(){
  if(!pending)return;
  const {command}=pending;
  return commit(reader=>(command.activityId?reader.activities:reader.options).approve(pending),next=>{
   setModel(next);
   setNotice(savedNotice(command));
  });
 }
 const controls={reviewActivity,warnings:model?.review.unresolved,activityChoices:trip?model?.activityChoices:null,view:model?.view,pending,notice,busy,saved:!!trip&&!model?.readOnly,preview,approve,cancel:()=>{setPending(null);setNotice(null)}};
 useEffect(()=>{
  let live=true;
  setModel(null);setReadFailed(false);setNotice(null);
  answerReader(source).read(trip).then(value=>{if(live)setModel(value)}).catch(()=>{if(live)setReadFailed(true)});
  return ()=>{live=false};
 },[source,trip,attempt]);
 function change(choice){
  if(!pending)return commit(reader=>reader.edit(model,choice),setModel);
 }
 function save(){
  return commit(reader=>reader.save(model),saved=>{
   onSaved(saved.id,saved.view.stops.map(x=>x.city).join(' — '),true,saved.revision);
  });
 }
 if(dates&&model?.dateChoice)return <ScrollView contentContainerStyle={s.body}>
  <DateConversion source={source} model={model} onSaved={onSaved} onClose={()=>setDates(false)} onBack={onBack}/>
 </ScrollView>;
 return <View style={{flex:1}}><ScrollView contentContainerStyle={s.body}>
  {!model&&!readFailed&&!error&&<View testID="program-loading" accessibilityLiveRegion="polite"><Txt>جارٍ فتح البرنامج…</Txt></View>}
  {readFailed&&!error&&<>
   <Txt style={s.error}>تعذر فتح البرنامج. يمكنك استرجاع النسخة نفسها دون إعداد برنامج جديد.</Txt>
   <Button title="استرجع البرنامج" onPress={()=>{setReadFailed(false);setAttempt(attempt+1)}}/>
  </>}
  {error&&!error.read&&<Txt style={s.error}>تعذر التحقق من النسخة. راجع رحلاتي قبل المحاولة مجددًا.</Txt>}
  {model?.status==='projected'?<View testID="traveler-program" style={s.stack}>
   <Title>{trip?'مسودة محفوظة':draftTitle(model)}</Title>
   {model.readOnly&&<Txt>للاطلاع فقط في جلسة الاسترجاع</Txt>}
   {trip&&model.dateChoice&&!pending&&<Button title="اختيار تواريخ السفر" disabled={busy} onPress={()=>{onBegin?.();setDates(true)}}/>}
   <VisitMediaProvider key={model.requestId} value={model.activityMedia}>
    <Program controls={controls} model={model} editing={trip&&!pending&&model.choices?{choices:model.choices,busy,change}:null}/>
   </VisitMediaProvider>

  </View>:model&&<Txt>تعذر عرض الجدول من الأرشيف. لم يُرسل طلب جديد.</Txt>}
  <Button variant="quiet" title="العودة إلى رحلاتي" disabled={retrying||(busy&&!error)} onPress={onBack}/>
 </ScrollView>
  {error?.read&&<View style={s.footer} accessibilityLiveRegion="polite">
   <Txt style={s.error}>{error.failed?'لم نتمكن من مطابقة النسخة بعد.':'تعذر التحقق من الحفظ.'} المعروض هو النسخة السابقة.</Txt>
   <Button title={retrying?'جارٍ التحقق…':'تحقق من الحفظ دون إعادة الإرسال'} disabled={retrying} onPress={recheck}/>
  </View>}
  {notice?.removed&&<View style={s.footer} accessibilityLiveRegion="polite"><Txt style={s.line}>{notice.text}</Txt></View>}
  {model&&!model.readOnly&&!trip&&!error&&canSave(model)&&<View style={s.footer}><Button title="احفظ في رحلاتي" disabled={busy} onPress={save}/></View>}
 </View>;
}
const block={padding:12,borderRadius:radius.card,gap:5};
const s=StyleSheet.create({
 body:{width:'100%',maxWidth:820,alignSelf:'center',padding:16,gap:16,backgroundColor:c.bg},
 stack:{gap:12},tabs:{gap:8},card:{...block,backgroundColor:c.surface},leg:{paddingVertical:3,paddingHorizontal:8,borderStartWidth:2,borderColor:c.primary},
 overview:{...block,backgroundColor:c.surface},day:{color:c.primary},footer:{padding:10,backgroundColor:c.surface},
 hero:{...block,backgroundColor:c.header},heading:{fontSize:size.xl,color:c.onHeader},light:{color:c.onHeaderMuted},
 title:{fontSize:size.lg,color:c.primary},line:{color:c.text},url:{color:c.primary,textDecorationLine:'underline'},
 timingNote:{backgroundColor:c.warnBg,padding:6},
 warn:{...block,backgroundColor:c.warnBg},error:{color:c.dangerFg},time:{flexDirection:'row-reverse',flexWrap:'wrap',columnGap:10,alignItems:'center'},
 clock:{writingDirection:'ltr',color:c.primary}
});
