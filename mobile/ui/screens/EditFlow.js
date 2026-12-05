// نقل نشاط أو حذفه عبر اقتراح ومراجعة الانتقالات — issues #35 و#16.
// Nothing changes in the trip until the reviewed proposal is approved (route-approve).
import React,{useState} from 'react';
import {Pressable,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import {Banner,Button,Card,SectionHeader,Txt} from '../components';
const em=require('../edit-model.cjs');
const places=require('../../place-selection.cjs');
const f=require('../format.cjs');
const {color:c,space,size}=require('../tokens.cjs');

function Radio({options,value,onChange,label}){
 return <View style={s.radios} accessibilityRole="radiogroup" accessibilityLabel={label}>
  {options.map(o=>{const on=o.value===value;return <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{checked:on}} aria-checked={on} onPress={()=>onChange(o.value)} style={[s.radio,on&&s.radioOn]}>
   <Txt weight={on?'semibold':'regular'} style={{color:on?c.primary:c.text,textAlign:'center'}}>{o.label}</Txt></Pressable>})}
 </View>;
}

function ChooseDay({model,value,onChange}){
 const options=model.days.map((d,i)=>({value:d.id,label:`اليوم ${i+1} · ${f.shortDate(d.date)}`}));
 return <View style={s.gap}>
  <SectionHeader title="إلى أي يوم؟"/>
  <Radio label="اليوم" options={options} value={value} onChange={onChange}/>
  <Txt style={s.muted}>نختار أول وقت يتسع له دون المساس بموعد ثابت، وتراجعه قبل أي تغيير.</Txt>
 </View>;
}

function Impact({view,onAlternative}){
 if(view.state==='conflict')return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>لا يتسع في هذا الوقت</Txt>
  {view.issues.map(i=><Txt key={i.text} style={s.muted}>{i.text}</Txt>)}
  {view.alternatives.length>0&&<><Txt weight="semibold">أوقات ممكنة:</Txt>
   <View style={s.wrap}>{view.alternatives.map(a=><Button key={a.start} variant="outline" title={a.label} onPress={()=>onAlternative(a.start)}/>)}</View></>}
 </Card>;
 return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>ما سيتغير</Txt>
  {view.lines.map(l=><Txt key={l}>• {l}</Txt>)}
  <Txt style={s.muted}>الأيام المتأثرة: {view.days}</Txt>
  {view.issues.map(i=><Banner key={i.text} tone={i.blocking?'danger':'warn'} text={i.text}/>)}
  <Txt style={s.caption}>{view.note}</Txt>
 </Card>;
}

function StopSearch({label,locality,search,onPick}){
 const [name,setName]=useState(label),[city,setCity]=useState(locality??''),[found,setFound]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const run=()=>{
  let query;
  try{query=places.placeQuery(name,city)}catch(e){setError(e.message);return}
  setBusy(true);setError('');setFound(null);
  search(query).then(r=>setFound(places.candidates(r))).catch(e=>setError(e.message||'تعذر البحث')).finally(()=>setBusy(false));
 };
 const pick=p=>{
  try{onPick(places.selectPlace(found,p.placeId),p.name)}catch(e){setError(e.message);setFound(null)}
 };
 return <View style={s.search}>
  <TextInput accessibilityLabel="اسم المكان" value={name} onChangeText={setName} style={s.input}/>
  <TextInput accessibilityLabel="المدينة والدولة" placeholder="المدينة والدولة" value={city} onChangeText={setCity} style={s.input}/>
  <Button variant="outline" title={busy?'جارٍ البحث…':'ابحث'} disabled={busy} onPress={run}/>
  {error!==''&&<Banner tone="danger" text={error}/>}
  {found?.places.length===0&&<Txt style={s.muted}>لا نتائج؛ غيّر الاسم أو المدينة.</Txt>}
  {found?.places.map(p=><Pressable key={p.placeId} accessibilityRole="button" accessibilityLabel={`اختر ${p.name}`} onPress={()=>pick(p)} style={s.result}>
   <Txt weight="semibold">{p.name}</Txt>{p.address&&<Txt style={s.caption}>{p.address}</Txt>}
  </Pressable>)}
 </View>;
}

function RouteStep({view,locality,search,open,onOpen,onPick,onMode}){
 return <View style={s.gap}>
  <Banner tone="info" text="أكّد مكان كل محطة باختياره من نتائج البحث، واختر وسيلة كل انتقال. لا نطابق الأماكن بالاسم تلقائيًا."/>
  {view.days.map(d=><Card key={d.dayId} style={s.gap}>
   <Txt weight="bold" accessibilityRole="header" aria-level={2}>{d.title}</Txt>
   {d.stops.map(st=><View key={st.key} style={s.stop}>
    <View style={s.line}>
     <View style={{flex:1}}><Txt weight="semibold">{st.label}</Txt>{st.role&&<Txt style={s.caption}>{st.role}</Txt>}</View>
     {st.chosen&&<Txt style={{color:c.primary,fontSize:size.sm}}>✓ {st.chosen}</Txt>}
     {st.saved&&open!==st.key&&<Button variant="quiet" title="غيّر" accessibilityHint={`يغيّر المكان المؤكد سابقًا لـ${st.label}`} onPress={()=>onOpen(st.key)}/>}
     {!st.chosen&&open!==st.key&&<Button variant="outline" title="حدد المكان" onPress={()=>onOpen(st.key)}/>}
    </View>
    {!st.chosen&&st.reuse&&open!==st.key&&<Button variant="quiet" title={`نفس المكان: ${st.reuse.name}`} onPress={()=>onPick(st,{placeId:st.reuse.placeId,confirmed:true},st.reuse.name)}/>}
    {open===st.key&&<StopSearch label={st.label} locality={locality} search={search} onPick={(p,name)=>onPick(st,p,name)}/>}
   </View>)}
   {d.legs.map(l=><View key={`${l.day}:${l.index}`} style={s.leg}>
    <Txt>{l.text}</Txt><Txt style={s.caption}>{l.window}</Txt>
    <Radio label={`وسيلة ${l.text}`} options={[{value:'walk',label:em.MODE.walk},{value:'transit',label:em.MODE.transit}]} value={l.mode} onChange={m=>onMode(l,m)}/>
   </View>)}
  </Card>)}
 </View>;
}

function Review({view}){
 if(view.state==='blocked')return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>لا يمكن الاعتماد بعد</Txt>
  {view.issues.map(t=><Banner key={t} tone="danger" text={t}/>)}
  {view.suggestion&&<Txt>{view.suggestion}</Txt>}
 </Card>;
 return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>الانتقالات بعد التعديل</Txt>
  {view.days.map(d=><View key={d.dayId} style={s.gap}>
   <Txt weight="semibold">{d.title}</Txt>
   {d.legs.map(l=><View key={l.key}><Txt>{l.text}</Txt><Txt style={s.caption}>{l.detail}</Txt></View>)}
  </View>)}
  <Txt style={s.caption}>{view.note}</Txt>
 </Card>;
}

export default function EditFlow({kind,activity,model,locality,api,onDone,onCancel}){
 const [step,setStep]=useState(kind==='move'?'choose':'confirm');
 const [dayId,setDayId]=useState(activity.dayId);
 const [impact,setImpact]=useState(null);
 const [route,setRoute]=useState(null);// {proposalId,template,selection,chosen}
 const [open,setOpen]=useState(null);
 const [review,setReview]=useState(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const call=(promise,then)=>{
  setBusy(true);setError('');
  promise.then(then).catch(e=>{
   if(e.body?.status==='route_review_blocked'){setReview(em.reviewView(e.body,null));setStep('review');return}
   setError(em.editError(e));
  }).finally(()=>setBusy(false));
 };
 const preview=start=>{
  const body=kind==='remove'?{kind,baseRevision:model.revision,activityId:activity.activityId}
   :{kind,baseRevision:model.revision,activityId:activity.activityId,dayId,...(start===undefined?{}:{start})};
  call(api.preview(body),r=>{setImpact(em.impactView(r,model));setStep('impact')});
 };
 const startRoute=()=>call(api.template(impact.proposalId),t=>{
  setRoute({proposalId:impact.proposalId,template:t,selection:em.routeSelection(t),chosen:{}});setStep('route');
 });
 const pick=(st,p,name)=>{
  setRoute(r=>({...r,selection:em.changedStop(r.selection,st.day,st.index,p.placeId,p.confirmed),chosen:{...r.chosen,[st.key]:{label:st.label,placeId:p.placeId,name}}}));
  setOpen(null);
 };
 const mode=(l,m)=>setRoute(r=>({...r,selection:em.changedMode(r.selection,l.day,l.index,m)}));
 const runReview=()=>call(api.review(route.proposalId,route.selection),r=>{setReview(em.reviewView(r,route.template));setStep('review')});
 const approve=()=>call(api.approve(route.proposalId,review.reviewId),()=>onDone(kind==='remove'?'حُذف النشاط من برنامجك.':'نُقل النشاط في برنامجك.'));
 const routeView=route&&em.routeView(route.template,route.selection,route.chosen);
 const title=kind==='remove'?`حذف «${activity.title}»`:`نقل «${activity.title}»`;
 return <ScrollView contentContainerStyle={s.body}>
  <View style={s.head}>
   <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى النشاط" onPress={onCancel} style={s.back}><Txt style={{color:c.primary}}>→ النشاط</Txt></Pressable>
   <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>{title}</Txt>
   <Txt style={s.muted}>لا يتغير برنامجك قبل أن تراجع الأثر والانتقالات وتعتمد.</Txt>
  </View>
  {error!==''&&<Banner tone="danger" text={error}/>}
  {step==='choose'&&<><ChooseDay model={model} value={dayId} onChange={setDayId}/>
   <Button title={busy?'جارٍ الحساب…':'اعرض الأثر'} disabled={busy} onPress={()=>preview()}/></>}
  {step==='confirm'&&<Button title={busy?'جارٍ الحساب…':'اعرض أثر الحذف'} disabled={busy} onPress={()=>preview()}/>}
  {step==='impact'&&impact&&<><Impact view={impact} onAlternative={start=>preview(start)}/>
   {impact.state==='preview'&&<Button title={busy?'جارٍ التحميل…':'تابع لمراجعة الانتقالات'} disabled={busy||!impact.canContinue} onPress={startRoute}/>}
   {impact.state==='conflict'&&kind==='move'&&<Button variant="quiet" title="اختر يومًا آخر" onPress={()=>setStep('choose')}/>}</>}
  {step==='route'&&routeView&&<><RouteStep view={routeView} locality={locality} search={api.search} open={open} onOpen={setOpen} onPick={pick} onMode={mode}/>
   {!routeView.ready&&<Txt style={s.muted}>{`باقي ${routeView.missing} من المحطات بلا تأكيد.`}</Txt>}
   <Button title={busy?'جارٍ المراجعة…':'راجع الانتقالات'} disabled={busy||!routeView.ready} onPress={runReview}/></>}
  {step==='review'&&review&&<><Review view={review}/>
   {review.state==='ready'
    ?<Button title={busy?'جارٍ الحفظ…':'اعتمد التعديل'} disabled={busy} onPress={approve}/>
    :<Button variant="outline" title="عدّل الاختيارات" onPress={()=>setStep('route')}/>}</>}
  <Button variant="quiet" title="إلغاء دون تغيير" onPress={onCancel}/>
 </ScrollView>;
}
const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.lg,paddingBottom:120},
 head:{gap:6},back:{alignSelf:'flex-end',paddingVertical:6,minHeight:44,justifyContent:'center'},
 gap:{gap:8},wrap:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},
 line:{flexDirection:'row-reverse',alignItems:'center',gap:8},
 stop:{gap:6,paddingVertical:6,borderBottomWidth:1,borderBottomColor:c.border},
 leg:{gap:4,paddingVertical:6},
 radios:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},
 radio:{minHeight:44,paddingHorizontal:14,justifyContent:'center',borderRadius:12,borderWidth:1,borderColor:c.border,backgroundColor:c.surface},
 radioOn:{borderColor:c.primary,backgroundColor:c.primarySoft},
 search:{gap:8,padding:10,borderRadius:12,backgroundColor:c.bg},
 input:{minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
 result:{minHeight:44,padding:10,borderRadius:10,borderWidth:1,borderColor:c.border,backgroundColor:c.surface,gap:2},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
});
