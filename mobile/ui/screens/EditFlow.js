// نقل نشاط أو حذفه عبر اقتراح ومراجعة الانتقالات — issues #35 و#16.
// Nothing changes in the trip until the reviewed proposal is approved (route-approve).
import React,{useEffect,useRef,useState} from 'react';
import {Pressable,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import {Banner,Button,Card,SectionHeader,Txt} from '../components';
import {TimePicker} from '../Pickers';
import {BulkSuggest,Radio,StopSearch} from '../PlaceSearch';
const em=require('../edit-model.cjs');
const ap=require('../auto-places.cjs');
const am=require('../auto-mode.cjs');
const rm=require('../recheck-model.cjs');
const f=require('../format.cjs');
const {duration}=require('../day-model.cjs');
const {color:c,space,size}=require('../tokens.cjs');

function ChooseDay({model,value,onChange}){
 const options=model.days.map((d,i)=>({value:d.id,label:`اليوم ${i+1} · ${f.shortDate(d.date)}`}));
 return <View style={s.gap}>
  <SectionHeader title="إلى أي يوم؟"/>
  <Radio label="اليوم" options={options} value={value} onChange={onChange}/>
  <Txt style={s.muted}>نختار أول وقت يتسع له دون المساس بموعد ثابت، وتراجعه قبل أي تغيير.</Txt>
 </View>;
}

function Compose({draft,onChange,search,locality}){
 const set=(k,v)=>onChange({...draft,[k]:v});
 const [finding,setFinding]=useState(false);
 return <View style={s.gap}>
  <SectionHeader title="ما النشاط؟"/>
  <TextInput accessibilityLabel="اسم النشاط" placeholder="مثال: عرض موسيقي في الساحة" value={draft.title} onChangeText={v=>set('title',v)} style={s.input}/>
  <TextInput accessibilityLabel="المكان" placeholder="المكان (اسم أو عنوان عام)" value={draft.place} onChangeText={v=>onChange({...draft,place:v,placeChosen:false})} style={s.input}/>
  {draft.placeChosen&&<Txt style={{color:c.primary,fontSize:size.sm}}>✓ اخترته من نتائج البحث</Txt>}
  {!finding&&<Button variant="outline" title="ابحث عن المكان" accessibilityHint="يبحث بالاسم والمدينة ويملأ المكان من النتيجة التي تختارها" onPress={()=>setFinding(true)}/>}
  {finding&&<StopSearch label={draft.place||draft.title} locality={locality} search={search} onPick={(p,name)=>{onChange({...draft,place:name,placeChosen:true});setFinding(false)}}/>}
  <SectionHeader title="كم يستغرق؟"/>
  <Radio label="المدة" options={[...em.DURATIONS.map(n=>({value:n,label:duration(n)})),{value:null,label:'لا أعرف'}]} value={draft.duration} onChange={v=>set('duration',v)}/>
  <SectionHeader title="متى؟"/>
  <Radio label="متى نضيفه" options={[{value:'auto',label:'أول وقت يتسع'},{value:'fixed',label:'في وقت محدد'}]} value={draft.when} onChange={v=>set('when',v)}/>
  {draft.when==='fixed'&&<TimePicker label="الوقت المحدد" value={draft.at} onChange={v=>set('at',v)}/>}
  <Txt style={s.caption}>يبقى خاصًا برحلتك ويظهر «أضفته بنفسك»، ولا يدخل نتائج رِحلة العامة.</Txt>
 </View>;
}

function Impact({view,onAlternative}){
 if(view.state==='needs')return <Banner tone="info" text={view.text}/>;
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

function StopRow({st,open,locality,search,onOpen,onPick}){
 return <View style={s.stop}>
  <View style={s.line}>
   <View style={{flex:1}}><Txt weight="semibold">{st.label}</Txt>{st.role&&<Txt style={s.caption}>{st.role}</Txt>}</View>
   {st.chosen&&<Txt style={{color:c.primary,fontSize:size.sm}}>✓ {st.chosen}</Txt>}
   {st.chosen&&!st.locked&&open!==st.key&&<Button variant="quiet" title="غيّر" accessibilityHint={`يغيّر مكان ${st.label}`} onPress={()=>onOpen(st.key)}/>}
   {!st.chosen&&open!==st.key&&<Button variant="outline" title="حدد المكان" onPress={()=>onOpen(st.key)}/>}
  </View>
  {st.note&&<Txt style={s.caption}>{st.note}</Txt>}
  {!st.chosen&&st.options.length>0&&open!==st.key&&<View style={s.gap}>
   <Txt style={s.caption}>{ap.TEXT.choose}</Txt>
   {st.options.map(o=><Pressable key={o.placeId} accessibilityRole="button" accessibilityLabel={`اختر ${o.name}`} onPress={()=>onPick(st,{placeId:o.placeId,confirmed:true},o.name,o.address)} style={s.option}>
    <Txt weight="semibold">{o.name}</Txt>{o.address&&<Txt style={s.caption}>{o.address}</Txt>}
   </Pressable>)}
  </View>}
  {!st.chosen&&st.reuse&&open!==st.key&&<Button variant="quiet" title={`نفس المكان: ${st.reuse.name}`} onPress={()=>onPick(st,{placeId:st.reuse.placeId,confirmed:true},st.reuse.name)}/>}
  {open===st.key&&<StopSearch label={st.label} locality={locality} search={search} onPick={(p,name,address)=>onPick(st,p,name,address)}/>}
 </View>;
}

function Toggle({shown,text,onPress}){
 return <Pressable accessibilityRole="button" accessibilityState={{expanded:shown}} onPress={onPress} style={s.toggle}>
  <Txt style={{color:c.primary,fontSize:size.sm}}>{text}{shown?' · إخفاء':' · عرض'}</Txt>
 </Pressable>;
}

// Only stops that still need a place are open; confirmed ones and transport modes are folded
// (defaults kept) so a small edit is not a review of the whole day.
function DayRoute({d,open,locality,search,onOpen,onPick,onMode}){
 const [showDone,setShowDone]=useState(false),[showModes,setShowModes]=useState(false);
 const row=st=><StopRow key={st.key} st={st} open={open} locality={locality} search={search} onOpen={onOpen} onPick={onPick}/>;
 const pending=d.stops.filter(st=>!st.chosen||open===st.key),done=d.stops.filter(st=>st.chosen&&open!==st.key);
 return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>{d.title}</Txt>
  {pending.map(row)}
  {done.length>0&&<Toggle shown={showDone} text={`✓ ${done.length} محطات مؤكدة`} onPress={()=>setShowDone(v=>!v)}/>}
  {showDone&&done.map(row)}
  {d.legs.length>0&&<Toggle shown={showModes} text={`الانتقالات: ${d.modeSummary}`} onPress={()=>setShowModes(v=>!v)}/>}
  {showModes&&d.legs.map(l=><View key={`${l.day}:${l.index}`} style={s.leg}>
   <Txt>{l.text}</Txt><Txt style={s.caption}>{l.window}</Txt>
   <Radio label={`وسيلة ${l.text}`} options={[{value:'walk',label:em.MODE.walk},{value:'transit',label:em.MODE.transit}]} value={l.mode} onChange={m=>onMode(l,m)}/>
  </View>)}
 </Card>;
}

export function RouteStep({view,locality,search,open,onOpen,onPick,onMode,groups,onApplyGroup}){
 const pending=view.days.flatMap(d=>d.stops.filter(st=>!st.chosen));
 const confirmAll=picks=>{for(const p of picks)for(const st of pending.filter(x=>x.label===p.label))onPick(st,p.pick,p.name)};
 return <View style={s.gap}>
  <Banner tone="info" text={view.hint}/>
  <BulkSuggest stops={pending} locality={locality} search={search} onConfirm={confirmAll}/>
  {groups.map(g=><Card key={g.label} style={s.gap}>
   <Txt>{`هل «${g.name}» هو «${g.label}» في كل الأيام؟`}</Txt>
   <Button title={`طبّق: ${g.text}`} onPress={()=>onApplyGroup(g)}/>
  </Card>)}
  {view.days.map(d=><DayRoute key={d.dayId} d={d} open={open} locality={locality} search={search} onOpen={onOpen} onPick={onPick} onMode={onMode}/>)}
 </View>;
}

// Places Rihla found for this change, shown before approval so a wrong match can be changed.
function FoundPlaces({list,onChange}){
 if(!list.length)return null;
 return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>الأماكن</Txt>
  <Txt style={s.caption}>{ap.TEXT.review}</Txt>
  {list.map(p=><View key={p.label+p.name} style={s.gap}><Txt weight="semibold">{p.label}</Txt><Txt>{p.name}</Txt>{p.address&&<Txt style={s.caption}>{p.address}</Txt>}{p.conflict&&<Txt style={{color:c.warnFg,fontSize:size.sm}}>{ap.TEXT.conflict}</Txt>}</View>)}
  <Button variant="outline" title="غيّر مكانًا" onPress={onChange}/>
 </Card>;
}

function Review({view,title}){
 if(view.state==='blocked')return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>لا يمكن الاعتماد بعد</Txt>
  {view.issues.map(t=><Banner key={t} tone="danger" text={t}/>)}
  {view.suggestion&&<Txt>{view.suggestion}</Txt>}
 </Card>;
 return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>{title}</Txt>
  {view.days.map(d=><View key={d.dayId} style={s.gap}>
   <Txt weight="semibold">{d.title}</Txt>
   {d.legs.map(l=><View key={l.key}><Txt>{l.text}</Txt><Txt style={s.caption}>{l.detail}</Txt></View>)}
  </View>)}
  <Txt style={s.caption}>{view.note}</Txt>
 </Card>;
}

// place: «أين نضعه؟» already created the proposal; the flow starts at its route review.
// recheck (#311): a no-op proposal for one day, then the same route review with saved choices.
const FIRST={move:'choose',remove:'confirm',add:'compose',place:'loading',recheck:'loading'};
const DONE={remove:'حُذف النشاط من برنامجك.',move:'نُقل النشاط في برنامجك.',add:'أُضيف النشاط إلى برنامجك.',place:'أُضيف النشاط إلى برنامجك.',recheck:rm.TEXT.done};
const FROM_DAY=new Set(['add','place','recheck']);

export default function EditFlow({kind,activity,model,locality,api,proposalId,onDone,onCancel}){
 const [step,setStep]=useState(FIRST[kind]);
 const [draft,setDraft]=useState({title:'',place:'',duration:60,when:'auto',at:''});
 const [dayId,setDayId]=useState(activity.dayId);
 const [impact,setImpact]=useState(null);
 const [route,setRoute]=useState(null);// {proposalId,template,selection,chosen}
 const [open,setOpen]=useState(null);
 const [review,setReview]=useState(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[note,setNote]=useState(null),[modeNotes,setModeNotes]=useState([]);
 const call=(promise,then)=>{
  setBusy(true);setError('');
  promise.then(then).catch(e=>{
   if(e.body?.status==='route_review_blocked'){
    const view=em.reviewView(e.body,route?.template,model);
    setReview(view);setRoute(r=>r&&em.dropObsolete(r,view.obsolete));setStep('review');return;
   }
   setError(em.editError(e));
  }).finally(()=>setBusy(false));
 };
 const requestFor=start=>{
  if(kind==='add')return em.addRequest(model,activity.dayId,start===undefined?{...draft,at:draft.when==='fixed'?draft.at:''}:{...draft,at:f.clock(start)});
  if(kind==='remove')return {kind,baseRevision:model.revision,activityId:activity.activityId};
  return {kind,baseRevision:model.revision,activityId:activity.activityId,dayId,...(start===undefined?{}:{start})};
 };
 const preview=start=>{
  let body;
  try{body=requestFor(start)}catch(e){setError(e.message);return}
  call(api.preview(body),r=>{setImpact(em.impactView(r,model));setStep('impact')});
 };
 // Saved places are kept; any stop without one is found by Rihla, then the transitions are
 // reviewed at once. Only a place the search could not find is left to choose by hand.
 // A leg that does not fit is switched to the mode the server found fitting, then reviewed again.
 const reviewed=(pid,sel,t)=>am.reviewFitting(x=>api.review(pid,x),sel).then(({result,selection,changes,exhausted})=>{
  setModeNotes([...changes.map(c=>am.changeText(c,t)),...(exhausted?[am.EXHAUSTED(changes.length)]:[])]);
  const view=em.reviewView(result,t,model);
  setRoute(r=>r&&em.dropObsolete({...r,selection},view.obsolete??[]));setReview(view);setStep('review');
 });
 const routeFor=pid=>{
  setNote(null);setModeNotes([]);
  let prepared=null;
  call(api.template(pid).then(t=>ap.prepare({proposalId:pid,template:t,selection:em.routeSelection(t),chosen:{}},locality,api.search)).then(p=>{
   prepared=p;setRoute(p.route);
   if(p.missing.length){setNote(ap.noteFor(p));setStep('route');return null}
   return reviewed(pid,p.route.selection,p.route.template);
  }).catch(e=>{
   if(prepared&&e.body?.status==='route_review_blocked'){
    const view=em.reviewView(e.body,prepared.route.template,model);
    setReview(view);setRoute(r=>r&&em.dropObsolete(r,view.obsolete));setStep('review');return;
   }
   throw e;
  }));
 };
 const startRoute=()=>routeFor(impact.proposalId);
 const recheck=()=>{
  let body;
  try{body=rm.recheckRequest(model,activity.dayId)}catch(e){setError(e.message);return}
  call(api.propose(body),p=>{
   const titles=rm.moved(model,activity.dayId,p);
   if(titles.length){setError(rm.TEXT.moved(titles));return}
   routeFor(p.id);
  });
 };
 // Runs once on open: a placement starts at its route review, a re-check first asks for its proposal.
 const begin=useRef(null);
 begin.current=()=>{
  if(kind==='place'&&proposalId){routeFor(proposalId)}
  if(kind==='recheck'){recheck()}
 };
 useEffect(()=>begin.current(),[]);
 const pick=(st,p,name,address=null)=>{
  setRoute(r=>({...r,selection:em.changedStop(r.selection,st.day,st.index,p.placeId,p.confirmed),chosen:{...r.chosen,[st.key]:{label:st.label,placeId:p.placeId,name,address}}}));
  setOpen(null);
 };
 const mode=(l,m)=>setRoute(r=>({...r,selection:em.changedMode(r.selection,l.day,l.index,m)}));
 const runReview=()=>{setModeNotes([]);call(reviewed(route.proposalId,route.selection,route.template))};
 const done=kind==='remove'?em.removalDone(!!activity.booked,DONE.remove):DONE[kind];
 const approve=()=>call(api.approve(route.proposalId,review.reviewId),()=>onDone(done));
 const routeView=route&&em.routeView(route.template,route.selection,route.chosen,model);
 const title={remove:`حذف «${activity.title}»`,move:`نقل «${activity.title}»`,add:'أضف نشاطًا من عندك',place:`أضف «${activity.title}»`,recheck:rm.TEXT.title}[kind];
 const fromDay=FROM_DAY.has(kind),isRecheck=kind==='recheck',approveLabel=isRecheck?rm.TEXT.approve:'اعتمد التعديل';
 return <ScrollView contentContainerStyle={s.body}>
  <View style={s.head}>
   <Pressable accessibilityRole="button" accessibilityLabel={fromDay?'رجوع إلى اليوم':'رجوع إلى النشاط'} onPress={onCancel} style={s.back}><Txt style={{color:c.primary}}>{fromDay?'→ اليوم':'→ النشاط'}</Txt></Pressable>
   <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>{title}</Txt>
   <Txt style={s.muted}>{isRecheck?rm.TEXT.intro:'لا يتغير برنامجك قبل أن تراجع الأثر والانتقالات وتعتمد.'}</Txt>
  </View>
  {error!==''&&<Banner tone="danger" text={error}/>}
  {step==='choose'&&<><ChooseDay model={model} value={dayId} onChange={setDayId}/>
   <Button title={busy?'جارٍ الحساب…':'اعرض الأثر'} disabled={busy} onPress={()=>preview()}/></>}
  {step==='loading'&&error===''&&<Txt style={s.muted}>{busy?'جارٍ تجهيز مراجعة الانتقالات…':'تعذر فتح المراجعة.'}</Txt>}
  {step==='compose'&&<><Compose draft={draft} onChange={setDraft} search={api.search} locality={locality}/>
   <Button title={busy?'جارٍ الحساب…':'اعرض الأثر'} disabled={busy||!draft.title.trim()} onPress={()=>preview()}/></>}
  {kind==='remove'&&activity.booked&&<Banner text={em.removalNotice(true)}/>}
  {step==='confirm'&&<Button title={busy?'جارٍ الحساب…':'اعرض أثر الحذف'} disabled={busy} onPress={()=>preview()}/>}
  {step==='impact'&&impact&&<><Impact view={impact} onAlternative={start=>preview(start)}/>
   {impact.state==='preview'&&<Button title={busy?'جارٍ التحميل…':'تابع لمراجعة الانتقالات'} disabled={busy||!impact.canContinue} onPress={startRoute}/>}
   {impact.state==='conflict'&&kind==='move'&&<Button variant="quiet" title="اختر يومًا آخر" onPress={()=>setStep('choose')}/>}
   {impact.state!=='preview'&&kind==='add'&&<Button variant="outline" title="عدّل التفاصيل" onPress={()=>setStep('compose')}/>}</>}
  {step==='route'&&note&&<Banner tone="info" text={note}/>}
  {step==='route'&&routeView&&<><RouteStep view={routeView} locality={locality} search={api.search} open={open} onOpen={setOpen} onPick={pick} onMode={mode}
    groups={em.reuseGroups(routeView)} onApplyGroup={g=>setRoute(r=>em.applyReuse(r,g))}/>
   {!routeView.ready&&<Txt style={s.muted}>{`باقي ${routeView.missing} من المحطات بلا تأكيد.`}</Txt>}
   <Button title={busy?'جارٍ المراجعة…':'راجع الانتقالات'} disabled={busy||!routeView.ready} onPress={runReview}/></>}
  {step==='review'&&review&&<>{modeNotes.map(t=><Banner key={t} tone="info" text={t}/>)}
   {review.state==='ready'&&<FoundPlaces list={ap.placesView(route).filter(p=>p.auto)} onChange={()=>setStep('route')}/>}
   <Review view={review} title={isRecheck?rm.TEXT.reviewTitle:'الانتقالات بعد التعديل'}/>
   {review.state==='ready'
    ?<Button title={busy?'جارٍ الحفظ…':approveLabel} disabled={busy} onPress={approve}/>
    :<Button variant="outline" title="عدّل الاختيارات" onPress={()=>setStep('route')}/>}</>}
  <Button variant="quiet" title="إلغاء دون تغيير" onPress={onCancel}/>
 </ScrollView>;
}
const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.lg,paddingBottom:120},
 head:{gap:6},back:{alignSelf:'flex-end',paddingVertical:6,minHeight:44,justifyContent:'center'},
 gap:{gap:8},toggle:{minHeight:44,justifyContent:'center'},wrap:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},
 line:{flexDirection:'row-reverse',alignItems:'center',gap:8},
 stop:{gap:6,paddingVertical:6,borderBottomWidth:1,borderBottomColor:c.border},
 leg:{gap:4,paddingVertical:6},
 option:{minHeight:44,padding:10,borderRadius:10,borderWidth:1,borderColor:c.border,backgroundColor:c.surface,gap:2},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
 input:{minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
});
