// «خطة العودة» — #383. Read-only estimate from the last stay to the departure airport (or home);
// nothing is saved, moved or booked. Missing departure facts are asked for, never guessed.
import React,{useEffect,useRef,useState} from 'react';
import {ScrollView,TextInput,View} from 'react-native';
import {Banner,Button,Card,Txt} from '../components';
import {TimePicker} from '../Pickers';
import {Radio,StopSearch} from '../PlaceSearch';
import {FlowHeader,flow as s} from '../FlowParts';
import LocationCapture from '../../LocationCapture';
import {useFixture} from '../fixture-context';
const rp=require('../return-plan-model.cjs');
const {color:c}=require('../tokens.cjs');

function Input({label,value,onChange,placeholder}){
 return <View style={{gap:4}}>
  <Txt weight="semibold">{label}</Txt>
  <TextInput accessibilityLabel={label} placeholder={placeholder} placeholderTextColor={c.muted} value={value} onChangeText={onChange} style={s.input} autoCapitalize="characters"/>
 </View>;
}

function Departure({days,zone,busy,onSubmit}){
 const [form,setForm]=useState({airport:'',date:days.at(-1)?.value??'',time:''}),[error,setError]=useState('');
 const set=(k,v)=>{setForm(x=>({...x,[k]:v}));setError('')};
 const submit=()=>{const r=rp.manualDeparture(form,zone);if(r.error){setError(r.error);return}onSubmit(r.value)};
 return <Card style={s.gap}>
  <Input label="مطار الإقلاع" value={form.airport} onChange={v=>set('airport',v)} placeholder="IST"/>
  <Txt weight="semibold">يوم الإقلاع</Txt>
  <Radio label="يوم الإقلاع" options={days} value={form.date} onChange={v=>set('date',v)}/>
  <TimePicker label="وقت الإقلاع" value={form.time} onChange={v=>set('time',v)} fallbackHour={12}/>
  {error!==''&&<Banner tone="danger" text={error}/>}
  <Txt style={s.caption}>كما في تذكرتك وبتوقيت مدينة الإقلاع. نستخدمه لهذا الاقتراح فقط، وليس تأكيدًا من الناقل.</Txt>
  <Button title="احسب وقت الخروج" disabled={busy} onPress={submit}/>
 </Card>;
}

// #476: the stored ticket's departure, read by the server; one tap confirms exactly what is shown.
function TicketReview({review,busy,onUse}){
 return <Card style={s.gap}>
  <Txt weight="semibold">{review.text}</Txt>
  <Txt style={s.caption}>{review.note}</Txt>
  <Button title="نعم، هذا موعد رحلتي" disabled={busy} onPress={onUse}/>
  <Txt style={s.caption}>إن كان مختلفًا، أدخله كما في تذكرتك أدناه.</Txt>
 </Card>;
}

// #476: when the airport's place is not known, the traveler finds it and confirms it explicitly.
function AirportPick({code,city,candidates,search,busy,onConfirm}){
 const [picked,setPicked]=useState(null);
 return <Card style={s.gap}>
  <Txt weight="semibold">{`حدد موقع مطار ${code}`}</Txt>
  {candidates.length>0&&<Txt style={s.caption}>{'مطارات بهذا الرمز للمساعدة فقط، وليست موقعًا معتمدًا: '+candidates.map(c=>c.text).join('؛ ')}</Txt>}
  {!picked&&<StopSearch label={`مطار ${code}`} locality={city} search={search} onPick={(selection,name,address)=>setPicked({placeId:selection.placeId,name,address})}/>}
  {picked&&<>
   <Txt>{picked.name}{picked.address?` — ${picked.address}`:''}</Txt>
   <Button title={`نعم، هذا مطار رحلتي (${code})`} disabled={busy} onPress={()=>onConfirm(picked.placeId)}/>
   <Button variant="quiet" title="اختر مكانًا آخر" disabled={busy} onPress={()=>setPicked(null)}/>
   <Txt style={s.caption}>اختيارك إقرار منك وليس تأكيدًا من الناقل؛ نتحقق أن المكان مطار يوافق تذكرتك.</Txt>
  </>}
 </Card>;
}

function Ready({view,busy,onAdjust}){
 return <>
  <Card style={s.gap}>
   <Txt weight="bold" accessibilityLiveRegion="polite">{view.text}</Txt>
   {view.origin&&<Txt style={s.muted}>من: {view.origin}</Txt>}
   {view.destination&&<Txt style={s.muted}>إلى: {view.destination}</Txt>}
   {view.flight&&<Txt style={s.muted}>{view.flight.text}{view.flight.reported?' (من بيانات تذكرتك)':''}</Txt>}
  </Card>
  {view.options.map(o=><Card key={o.key} style={s.gap}><Txt>{o.text}</Txt><Txt style={s.caption}>{o.retrieved}</Txt></Card>)}
  {view.buffers.map(b=><Card key={b.kind} style={s.gap}>
   <Txt weight="semibold">{b.text}</Txt>
   <Txt style={s.caption}>{b.source}</Txt>
   {b.adjustable&&<View style={s.row}>
    <Button flex variant="outline" title="أقل 15 دقيقة" accessibilityHint={`يقلل ${b.text} ويعيد الحساب`} disabled={busy||b.minutes<15} onPress={()=>onAdjust(b.kind,-15)}/>
    <Button flex variant="outline" title="أكثر 15 دقيقة" accessibilityHint={`يزيد ${b.text} ويعيد الحساب`} disabled={busy} onPress={()=>onAdjust(b.kind,15)}/>
   </View>}
  </Card>)}
 </>;
}

export default function ReturnPlanFlow({model,dayId,api,onCancel}){
 const fixture=useFixture();
 const day=model.days.find(d=>d.id===dayId);
 const [choice,setChoice]=useState({}),[preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const run=next=>{
  setChoice(next);setBusy(true);setError('');
  api.preview(rp.request(model,next)).then(setPreview).catch(e=>setError(rp.errorText(e))).finally(()=>setBusy(false));
 };
 const begin=useRef(null);
 begin.current=()=>run({});
 useEffect(()=>begin.current(),[]);
 const view=preview?rp.view(preview,day?.date):null;
 const review=preview?rp.departureReview(preview):null,code=preview?rp.airportCode(preview):null;
 // A departure after midnight falls on the day after the trip's last day.
 const days=[...model.days.slice(-2).map(d=>d.date),nextDate(model.days.at(-1)?.date)].filter(Boolean).map(d=>({value:d,label:rp.dayLabel(d)}));
 const adjust=(kind,delta)=>{const next=rp.adjust(choice,preview,kind,delta);if(next)run(next)};
 return <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
  <FlowHeader subtitle="اقتراح لوقت الخروج من آخر إقامة. لا نحفظ شيئًا ولا نغيّر برنامجك ولا نحجز." onCancel={onCancel}>
   <Txt weight="bold" style={s.h1} accessibilityRole="header" aria-level={1}>خطة العودة</Txt>
  </FlowHeader>
  {error!==''&&<Banner tone="danger" text={error}/>}
  {busy&&!preview&&<Txt style={s.muted}>نحسب الاقتراح…</Txt>}
  {view&&view.state!=='ready_estimate'&&<Card style={s.gap}>
   <Txt weight="semibold">{view.text}</Txt>
   {view.flight&&<Txt style={s.muted}>{view.flight.text}</Txt>}
   {view.conflicts.map(k=><Banner key={k.key} tone="danger" text={k.text}/>)}
  </Card>}
  {review&&<TicketReview review={review} busy={busy} onUse={()=>run(rp.useTicket(choice,review))}/>}
  {view?.ask==='destination'&&code&&<AirportPick code={code} city={rp.airportCity(preview)} candidates={rp.airportCandidates(preview)} search={api.search} busy={busy} onConfirm={placeId=>{const next=rp.airportChoice(choice,preview,placeId);if(next)run(next)}}/>}
  {view?.ask==='departure'&&<Departure days={days} zone={preview.zone} busy={busy} onSubmit={manualDeparture=>run({...choice,manualDeparture})}/>}
  {view?.ask==='flight'&&view.choices.map(k=><Button key={k.key} variant="outline" title={k.text} disabled={busy} onPress={()=>run({...choice,bookingItemId:k.bookingItemId,segmentId:k.segmentId})}/>)}
  {view?.ask==='origin'&&<Card style={s.gap}>
   <Button variant="outline" title="من آخر إقامة" disabled={busy} onPress={()=>run({...choice,origin:{kind:'last_lodging'}})}/>
   <LocationCapture purpose="active" fixture={fixture} Button={Button} disabled={busy} onInvalidate={()=>{}} onCapture={fix=>run({...choice,origin:{kind:'current_location',locationConsent:true,latitude:fix.point.latitude,longitude:fix.point.longitude}})}/>
  </Card>}
  {(view?.ask==='destination'||view?.ask==='departure')&&<Button variant="quiet" title="لا رحلة طيران: أعود إلى مدينتي" disabled={busy} onPress={()=>run(rp.groundChoice(choice))}/>}
  {view?.state==='route_unavailable'&&<Button variant="outline" title="حاول مرة أخرى" disabled={busy} onPress={()=>run(choice)}/>}
  {view?.state==='ready_estimate'&&<Ready view={view} busy={busy} onAdjust={adjust}/>}
  {view&&<Txt style={s.caption}>{view.disclaimer}</Txt>}
  <Button variant="quiet" title="إغلاق" onPress={onCancel}/>
 </ScrollView>;
}

function nextDate(date){
 if(!date)return null;
 return new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10);
}
