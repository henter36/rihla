// «رحلة جديدة» (#34, #113): basics → AI draft → route review → approval → the saved trip.
// Nothing is saved before /approve; the draft is private and expires on the server.
import React,{useState} from 'react';
import {ActivityIndicator,Pressable,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import {Banner,Button,Card,SectionHeader,Txt} from '../components';
import {Radio} from '../PlaceSearch';
import {RouteStep} from './EditFlow';
const nt=require('../new-trip-model.cjs');
const em=require('../edit-model.cjs');
const {color:c,space,size}=require('../tokens.cjs');

function Chips({options,values,onToggle,label}){
 return <View style={s.wrap} accessibilityLabel={label}>
  {options.map(o=>{const on=values.includes(o.value);return <Pressable key={o.value} accessibilityRole="checkbox" accessibilityState={{checked:on}} aria-checked={on} onPress={()=>onToggle(o.value)} style={[s.chip,on&&s.chipOn]}>
   <Txt weight={on?'semibold':'regular'} style={{color:on?c.primary:c.text}}>{o.label}</Txt></Pressable>})}
 </View>;
}

function Field({label,value,onChange,placeholder,hint}){
 return <View style={s.gap}>
  <Txt weight="semibold">{label}</Txt>
  <TextInput accessibilityLabel={label} placeholder={placeholder} value={value} onChangeText={onChange} style={s.input}/>
  {hint&&<Txt style={s.caption}>{hint}</Txt>}
 </View>;
}

function Basics({form,onChange}){
 const set=(k,v)=>onChange({...form,[k]:v});
 const auto=nt.zoneFor(form.destination);
 return <View style={s.gap}>
  <Field label="إلى أين؟" value={form.destination} onChange={v=>set('destination',v)} placeholder="مثال: إسطنبول"/>
  {!auto&&form.destination.trim()!==''&&<><Txt style={s.caption}>في أي بلد؟ نحتاجه لتوقيت الوجهة.</Txt>
   <Radio label="البلد" options={nt.ZONES} value={form.zone} onChange={v=>set('zone',v)}/></>}
  <Field label="تاريخ البداية" value={form.startDate} onChange={v=>set('startDate',v)} placeholder="2026-12-20" hint={`تنتهي في ${nt.endDate(form)||'—'}`}/>
  <Txt weight="semibold">كم يومًا؟</Txt>
  <Radio label="عدد الأيام" options={Array.from({length:nt.MAX_DAYS},(_,i)=>({value:i+1,label:String(i+1)}))} value={form.days} onChange={v=>set('days',v)}/>
  <Field label="أين ستقيم؟" value={form.basePlace} onChange={v=>set('basePlace',v)} placeholder="اسم الفندق أو الحي" hint="يبدأ منه كل يوم وينتهي إليه. لا يُرسل لمحرك البحث."/>
  <Txt weight="semibold">ما يهمك؟</Txt>
  <Chips label="الاهتمامات" options={nt.INTERESTS} values={form.interests} onToggle={v=>set('interests',form.interests.includes(v)?form.interests.filter(x=>x!==v):[...form.interests,v])}/>
  <Txt weight="semibold">إيقاع اليوم</Txt>
  <Radio label="إيقاع اليوم" options={nt.PACES} value={form.pace} onChange={v=>set('pace',v)}/>
  <Txt weight="semibold">التنقل</Txt>
  <Radio label="التنقل" options={[{value:'walk',label:em.MODE.walk},{value:'transit',label:em.MODE.transit}]} value={form.mode} onChange={v=>set('mode',v)}/>
  <Pressable accessibilityRole="checkbox" accessibilityState={{checked:form.consent}} aria-checked={form.consent} onPress={()=>set('consent',!form.consent)} style={[s.consent,form.consent&&s.chipOn]}>
   <Txt>{form.consent?'☑':'☐'} أوافق على إرسال الوجهة والتواريخ والاهتمامات للبحث. لا يُرسل مكان إقامتك.</Txt>
  </Pressable>
 </View>;
}

function Draft({view}){
 return <View style={s.gap}>
  <Txt style={s.muted}>{view.summary}</Txt>
  <Banner tone="info" text={view.note}/>
  {view.expired&&<Banner tone="danger" text="انتهت صلاحية المسودة؛ ابدأ طلبًا جديدًا."/>}
  {view.issues.map(t=><Banner key={t} tone="danger" text={t}/>)}
  {view.days.map(d=><Card key={d.dayId} style={s.gap}>
   <Txt weight="bold" accessibilityRole="header" aria-level={2}>{d.title}</Txt>
   {d.empty&&<Txt style={s.muted}>لا أنشطة مقترحة لهذا اليوم.</Txt>}
   {d.items.map(i=><View key={i.id} style={s.item}>
    <Txt style={s.time}>{i.time}</Txt>
    <View style={{flex:1}}><Txt weight="semibold">{i.title}{i.fixed?' · ثابت':''}</Txt>{i.place&&<Txt style={s.caption}>{i.place}</Txt>}</View>
   </View>)}
  </Card>)}
  {view.withheld.length>0&&<><SectionHeader title="لم نُدرجها"/>{view.withheld.map(t=><Txt key={t} style={s.caption}>• {t}</Txt>)}</>}
  {view.blockedNote&&<Banner text={view.blockedNote}/>}
 </View>;
}

export default function NewTripFlow({api,onSaved,onCancel,initial=null}){
 const [form,setForm]=useState(()=>initial??nt.initialForm());
 const [step,setStep]=useState('basics');// basics → generating → draft → route → review
 const [attempt,setAttempt]=useState(null),[draft,setDraft]=useState(null);
 const [route,setRoute]=useState(null),[open,setOpen]=useState(null),[review,setReview]=useState(null),[accepted,setAccepted]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const call=(promise,then,onFail)=>{
  setBusy(true);setError('');
  return promise.then(then).catch(e=>{
   if(e.body?.status==='route_review_blocked'){setReview(em.reviewView(e.body,route?.template,draft?.model));setStep('review');return}
   setError(nt.generationError(e));onFail?.();
  }).finally(()=>setBusy(false));
 };
 const formError=nt.check(form);
 const generate=()=>{
  setStep('generating');
  call(api.requestId().then(({requestId})=>{setAttempt(requestId);return api.generate(nt.buildRequest(form,requestId))}),
   d=>{setDraft(d);setStep('draft')},()=>setStep('basics'));
 };
 // The generation may finish after a dropped connection: read it back without searching again.
 const recover=()=>call(api.read(attempt),d=>{setDraft(d);setStep('draft')});
 const startRoute=()=>call(api.template(attempt),t=>{setRoute({template:t,selection:em.routeSelection(t),chosen:{}});setStep('route')});
 const pick=(st,p,name)=>{
  setRoute(r=>({...r,selection:em.changedStop(r.selection,st.day,st.index,p.placeId,p.confirmed),chosen:{...r.chosen,[st.key]:{label:st.label,placeId:p.placeId,name}}}));
  setOpen(null);
 };
 const mode=(l,m)=>setRoute(r=>({...r,selection:em.changedMode(r.selection,l.day,l.index,m)}));
 const runReview=()=>call(api.review(attempt,route.selection),r=>{setReview(em.reviewView(r,route.template,draft.model));setAccepted(false);setStep('review')});
 const approve=()=>call(api.approve(attempt,review.reviewId),r=>onSaved(r.trip.id,r.trip.destination??form.destination.trim()));
 const routeView=route&&em.routeView(route.template,route.selection,route.chosen,draft?.model);
 const dv=draft&&nt.draftView(draft);
 const locality=form.destination.trim();
 const back={basics:onCancel,draft:null,route:()=>setStep('draft'),review:()=>setStep('route')}[step]??null;

 return <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
  <View style={s.head}>
   {back&&<Pressable accessibilityRole="button" accessibilityLabel="رجوع" onPress={back} style={s.back}><Txt style={{color:c.primary}}>→ رجوع</Txt></Pressable>}
   <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>{dv?dv.title:'رحلة جديدة'}</Txt>
   <Txt style={s.muted}>{{basics:'أخبرنا بالأساسيات، ونقترح برنامجًا لكل يوم تراجعه قبل الحفظ.',generating:'نبحث في المصادر ونبني البرنامج.',draft:'هذه مسودة. راجعها، ثم أكّد الأماكن والانتقالات لحفظ الرحلة.',route:'أكّد أماكن المحطات ووسيلة الانتقال.',review:'الانتقالات بعد المراجعة.'}[step]}</Txt>
  </View>
  {error!==''&&<Banner tone="danger" text={error}/>}

  {step==='basics'&&form.fromBooking&&<Card style={s.gap}>
   <Txt weight="semibold">من حجزك</Txt>
   <Txt style={s.muted}>عبّأنا الوجهة والتواريخ من الحجز؛ راجعها وأكمل الباقي.</Txt>
   {form.clipped&&<Txt style={s.caption}>{form.clipped}</Txt>}
   {(form.fixed??[]).map(x=><Txt key={x.date+x.start} style={s.caption}>• موعد ثابت: {x.title} · {x.date} {x.start}</Txt>)}
  </Card>}
  {step==='basics'&&<><Basics form={form} onChange={setForm}/>
   {formError&&form.destination.trim()!==''&&<Txt style={s.caption}>{formError}</Txt>}
   <Button title="اقترح البرنامج" disabled={busy||!!formError} onPress={generate}/>
   {attempt&&<Button variant="outline" title="استرجع الطلب السابق دون بحث جديد" disabled={busy} onPress={recover}/>}</>}

  {step==='generating'&&<Card style={[s.gap,{alignItems:'center'}]}>
   <ActivityIndicator color={c.primary} accessibilityLabel="جارٍ التوليد"/>
   <Txt style={s.muted}>قد يستغرق دقيقة أو أكثر. لا تغلق الشاشة.</Txt>
  </Card>}

  {step==='draft'&&dv&&<><Draft view={dv}/>
   {dv.canReview&&<Button title="أكّد الأماكن والانتقالات" disabled={busy} onPress={startRoute}/>}
   <Button variant="quiet" title="ابدأ من جديد" disabled={busy} onPress={()=>{setDraft(null);setAttempt(null);setRoute(null);setReview(null);setStep('basics')}}/></>}

  {step==='route'&&routeView&&<><RouteStep view={routeView} locality={locality} search={api.search} open={open} onOpen={setOpen} onPick={pick} onMode={mode}
    groups={em.reuseGroups(routeView)} onApplyGroup={g=>setRoute(r=>em.applyReuse(r,g))}/>
   {!routeView.ready&&<Txt style={s.muted}>باقي {routeView.missing} من المحطات بلا تأكيد.</Txt>}
   <Button title="راجع الانتقالات" disabled={busy||!routeView.ready} onPress={runReview}/></>}

  {step==='review'&&review&&<>
   {review.state==='blocked'?<Card style={s.gap}>
    <Txt weight="bold" accessibilityRole="header" aria-level={2}>لا يمكن الاعتماد بعد</Txt>
    {review.issues.map(t=><Banner key={t} tone="danger" text={t}/>)}
    <Button variant="outline" title="عدّل الأماكن أو الوسائل" onPress={()=>setStep('route')}/>
   </Card>:<>
    {review.days.map(d=><Card key={d.dayId} style={s.gap}>
     <Txt weight="semibold">{d.title}</Txt>
     {d.legs.map(l=><View key={l.key}><Txt>{l.text}</Txt><Txt style={s.caption}>{l.detail}</Txt></View>)}
    </Card>)}
    <Pressable accessibilityRole="checkbox" accessibilityState={{checked:accepted}} aria-checked={accepted} onPress={()=>setAccepted(v=>!v)} style={[s.consent,accepted&&s.chipOn]}>
     <Txt>{accepted?'☑':'☐'} أفهم أن الأنشطة مرشحات غير مؤكدة التوفر، ولا حجز.</Txt>
    </Pressable>
    <Button title={busy?'جارٍ الحفظ…':'احفظ الرحلة'} disabled={busy||!accepted} onPress={approve}/>
   </>}</>}
 </ScrollView>;
}

const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.lg,paddingBottom:120},
 head:{gap:6},back:{alignSelf:'flex-end',paddingVertical:6,minHeight:44,justifyContent:'center'},
 gap:{gap:8},wrap:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},
 chip:{minHeight:44,paddingHorizontal:14,justifyContent:'center',borderRadius:22,borderWidth:1,borderColor:c.border,backgroundColor:c.surface},
 chipOn:{borderColor:c.primary,backgroundColor:c.primarySoft},
 consent:{minHeight:44,padding:12,borderRadius:12,borderWidth:1,borderColor:c.border,backgroundColor:c.surface,justifyContent:'center'},
 input:{minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
 item:{flexDirection:'row-reverse',gap:10,alignItems:'flex-start'},time:{color:c.muted,minWidth:48,textAlign:'left',fontSize:size.sm},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
});
