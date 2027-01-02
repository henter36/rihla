// «ابدأ من أي شيء» (#583): the start of «رحلة جديدة», built on the owner-approved design
// (docs/ux/prototypes/unified-trip-start.html v1.1) and its request model (trip-request-model.cjs).
// Only the destination is required; time is optional. A dated request continues in the existing
// form while the contract still needs lodging, zone and mode; a flexible plan is approved (owner,
// 13 Dec) and waits for its contract, so nothing is sent for it yet.
import React,{useMemo,useState} from 'react';
import {ActivityIndicator,Pressable,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import ReferencePlan from '../ReferencePlan';
import {useResultSource} from '../fixture-context';
import {Banner,Button,Card,Txt} from '../components';
import {DestinationField,TravelDates} from '../TripChoices';
import {Radio} from '../PlaceSearch';
import {Stepper} from './PreferenceEditor';
const {destinationState}=require('../destination-choice.cjs');
const tr=require('../trip-request-model.cjs');
const fx=require('../unified-fixture-client.cjs');
const nt=require('../new-trip-model.cjs');
const pm=require('../picker-model.cjs');
const {color:c,space,size}=require('../tokens.cjs');

const WHEN=[{value:'flex',label:'لم أحدد بعد'},{value:'month',label:'شهر أو موسم'},{value:'dates',label:'تاريخ أو تاريخان'}];
const MONTHS=['ديسمبر','يناير','فبراير','مارس','الربيع','الصيف'].map(m=>({value:m,label:m}));
const LENGTHS=['نهاية أسبوع','أسبوع','أسبوعان'].map(m=>({value:m,label:m}));
// The earliest departure the generation accepts is tomorrow (generation-form: a future start).
const tomorrow=()=>pm.localToday(new Date(Date.now()+86400000));
// The v28 doors (owner, 14 Dec): the same list as «البداية»; the ones not built yet are named as coming.
const hm=require('../home-model.cjs');
const {firstStartableArrival}=require('../mail-model.cjs');
const DOOR=Object.fromEntries(hm.DOORS.map(d=>[d.id,d]));
const SOON=hm.DOORS.filter(d=>!d.ready).map(d=>d.title).join('، ')+'.';

const Part=({part})=><Txt weight="semibold" style={[s.part,part.missing&&s.partMissing]}>{part.text}</Txt>;

function Understanding({req,account}){
 const u=tr.understanding(req,account);
 return <Card style={s.understand}>
  <Txt style={s.caption}>فهمنا طلبك هكذا</Txt>
  <Txt style={s.line} accessibilityLiveRegion="polite">
   {'من '}<Part part={u.origin}/>{' إلى '}<Part part={u.destination}/>{'، '}<Part part={u.when}/>{'، '}<Part part={u.party}/>
   {u.extras.length?`، ${u.extras.join('، ')}`:''}
  </Txt>
 </Card>;
}

const Source=({entry})=>entry?<Txt style={[s.src,entry.source==='assumed'&&s.srcAssumed]}>{tr.SOURCE_LABEL[entry.source]}</Txt>:null;

function When({req,set}){
 const w=tr.effective(req).when.value;
 const t=tr.timing(req);
 const put=patch=>set('when',{...w,...patch});
 return <View style={s.gap}>
  <Radio label="متى؟" options={WHEN} value={w.mode} onChange={mode=>set('when',{mode})}/>
  {w.mode==='month'&&<>
   <Radio label="الشهر أو الموسم" options={MONTHS} value={w.month} onChange={month=>put({month})}/>
   <Radio label="المدة" options={LENGTHS} value={w.length} onChange={length=>put({length})}/>
   <Txt style={s.caption}>بلا سنة يبقى الموعد مرنًا، ونقترح الأقرب.</Txt>
  </>}
  {w.mode==='dates'&&<>
   <TravelDates when={w} min={tomorrow()} put={put}/>
   <Txt style={s.caption}>{t.kind==='dated'?'برنامج مؤرخ':'يكفي تاريخ واحد: تصور مرن مشروط به.'}</Txt>
  </>}
  {t.kind==='invalid'&&<Banner tone="danger" text={t.error}/>}
 </View>;
}

function Party({req,account,set}){
 const e=tr.effective(req,account);
 const ages=e.ages?.value??[];
 const setAge=(i,a)=>{const next=Array.from({length:e.children.value},(_,k)=>ages[k]??null);next[i]=a;set('ages',next)};
 return <View style={s.gap}>
  <View style={s.head}><Txt weight="semibold">المسافرون</Txt><Source entry={e.adults}/></View>
  <Stepper label="البالغون" value={e.adults.value} min={1} max={tr.MAX_PARTY} onChange={v=>set('adults',v)}/>
  <Stepper label="الأطفال" value={e.children.value} min={0} max={tr.MAX_PARTY} onChange={v=>set('children',v)}/>
  {e.children.value>0&&<>
   <Txt style={s.caption}>أعمار الأطفال تغيّر الأنشطة والإيقاع (اختياري).</Txt>
   {Array.from({length:e.children.value},(_,i)=><Stepper key={i} label={`عمر الطفل ${i+1}`} value={ages[i]??null} min={0} max={17} format={a=>`${a} سنة`} onChange={a=>setAge(i,a)}/>)}
  </>}
 </View>;
}

function Request({field,onField,req,account,setReq,onSubmit,onBack,localStart}){
 const [error,setError]=useState(null);
 const set=(k,v)=>{try{setReq(r=>tr.setField(r,k,v,'typed'));setError(null)}catch(error_){setError(error_.message)}};
 const e=tr.effective(req,account);
 const check=tr.check(req,account);
 const invalidDestination=Boolean(field.error);
 const [tried,setTried]=useState(false);
 const send=()=>{setTried(true);if(check.ok&&!invalidDestination)onSubmit()};
 return <View style={s.gap16}>
  <Pressable accessibilityRole="button" onPress={onBack} style={s.back}><Txt style={{color:c.primary}}>{localStart?'→ البداية':'→ ابدأ من أي شيء'}</Txt></Pressable>
  <Txt weight="bold" style={s.title} accessibilityRole="header" aria-level={1}>إلى أين تحب تسافر؟</Txt>
  <Understanding req={req} account={account}/>
  <View style={s.gap}>
   <View style={s.head}><Txt weight="semibold">إلى أين؟</Txt><Source entry={req.fields.destination}/></View>
   <DestinationField field={field} onChange={v=>{onField(v);set('destination',v.value)}}/>
  </View>
  <Card style={s.gap}><Txt weight="semibold">متى؟ <Txt style={s.caption}>اختياري</Txt></Txt><When req={req} set={set}/></Card>
  <Card style={s.gap}><Party req={req} account={account} set={set}/></Card>
  <Card style={s.gap}>
   <View style={s.head}><Txt weight="semibold">الانطلاق من</Txt><Source entry={e.origin}/></View>
   <TextInput accessibilityLabel="الانطلاق من" placeholder="مدينتك (اختياري، يحسّن الذهاب والعودة)" value={e.origin?.value??''} onChangeText={v=>set('origin',v)} style={s.input}/>
   {account&&<Pressable accessibilityRole="checkbox" accessibilityState={{checked:req.useAccount}} aria-checked={req.useAccount} onPress={()=>setReq(r=>tr.useAccount(r,!r.useAccount))} style={s.check}>
    <Txt>{req.useAccount?'☑':'☐'} استخدم معلوماتي المحفوظة لهذه الرحلة فقط</Txt>
   </Pressable>}
  </Card>
  {error&&<Banner tone="danger" text={error}/>}
  {tried&&check.errors.map(x=><Banner key={x.key} tone="danger" text={x.text}/>)}
  {check.warnings.map(w=><Banner key={w} tone="info" text={w}/>)}
  <Button title={localStart?'متابعة الطلب':'أعدّ رحلتي'} disabled={invalidDestination} onPress={send}/>
  {localStart?<Txt style={s.caption}>طلبك على هذا الجهاز فقط. يتطلب إعداد البرنامج جلسة متصلة ومراجعة طلبك قبل الإرسال.</Txt>:
  <Txt style={s.caption}>{check.kind==='dated'?'نكمل البرنامج المؤرخ في الخطوة التالية. لا يُرسل شيء قبلها، ولا حجز ولا دفع.':`دون تاريخين نبدأ بخطة مرنة. ${nt.SEND_NOTE} لا حجز ولا دفع.`}</Txt>}
 </View>;
}

// The flexible plan (#600): cities and nights, experiences, period and a cost with its basis.
// Unknown stays unknown; no dates, availability or booking.
// v28: the suggested dates first, with the model's reason; they stay a suggestion until approved.
function Suggested({v}){
 return <View style={s.suggested}>
  <Txt weight="semibold" style={s.suggestedTag}>{v.label}</Txt>
  <Txt weight="bold" style={{fontSize:size.lg}}>{v.range}</Txt>
  <Txt style={s.caption}>{v.reason}</Txt>
  <Txt style={s.caption}>لا تصبح تاريخي رحلتك حتى تحددهما أنت.</Txt>
 </View>;
}

export function FlexiblePlan({view}){
 return <View style={s.gap16}>
  {view.suggested&&<Suggested v={view.suggested}/>}
  <Txt style={s.muted}>{view.length}{view.nights?` · ${view.nights}`:''}</Txt>
  <Txt weight="semibold">{view.route.join(' ← ')}</Txt>
  {view.stops.map(st=><Card key={st.id} style={s.gap}>
   <View style={s.head}><Txt weight="bold">{st.city}</Txt><Txt style={s.caption}>{st.nights}</Txt></View>
   <Txt style={s.caption}>{st.reason}</Txt>
   {st.experiences.map(x=><Txt key={x.title}>• {x.title}<Txt style={s.caption}>{` — ${x.reason}${x.sourced?'':' (بلا مصدر بعد)'}`}</Txt></Txt>)}
  </Card>)}
  {view.period&&<Txt>{view.period}</Txt>}
  {view.cost&&<Card style={s.gap}><Txt weight="semibold">{view.cost.text}</Txt><Txt style={s.caption}>{view.cost.basis}</Txt></Card>}
  {view.unknown&&<Txt style={s.caption}>{view.unknown}</Txt>}
  {view.constraints.map(t=><Txt key={t} style={s.caption}>• {t}</Txt>)}
  {view.uncertainties.map(t=><Banner key={t} tone="info" text={t}/>)}
  {view.program&&<View style={s.gap}><Txt weight="bold" accessibilityRole="header" aria-level={2}>البرنامج على التواريخ المقترحة</Txt><ReferencePlan view={view.program}/></View>}
  <Txt style={s.caption}>{view.note}</Txt>
 </View>;
}

// The flexible plan through the test transport (#615): one request id for this request, kept for
// recovery; an unknown result is read back with the same request, never searched again.
// A request whose outcome is final no longer needs to be resumed.
const FINAL=new Set(['clarification','unavailable','invalid','saved','missing']);
function useFlexible(fixture,req,account,resume,onAttempt){
 // Fixed when the stage opens: the request does not change here, and a re-render must not resend it.
 // A resumed request (#320) keeps its id and body and is read back, never started again.
 const [{requestId,body,resumed}]=useState(()=>{
  if(resume)return {requestId:resume.requestId,body:{ok:true,body:resume.body},resumed:true};
  const id=fx.newRequestId();return {requestId:id,body:fx.requestBody(req,account,id),resumed:false};
 });
 // The shell's handler changes with each render; a changed handler must not resend the request.
 const attempt=React.useRef(onAttempt);
 attempt.current=onAttempt;
 const [state,setState]=useState(fixture?{busy:true}:null);
 const send=React.useCallback(step=>{
  if(!body.ok){setState({kind:'error',text:body.errors[0].text});return ()=>{}}
  let live=true;
  setState({busy:true});
  // Kept on the device before it is sent, so closing the app cannot lose it.
  const writing=step==='start'&&attempt.current(requestId,body.body.context.destination.value??'',body.body);
  const pending=writing?Promise.resolve(writing).then(ok=>ok===false?null:fixture.start(body.body)):fixture[step](body.body);
  pending.then(env=>{
   if(!live||!env)return;
   const next=fx.attemptView(env,requestId);
   if(FINAL.has(next.kind))attempt.current(null);
   setState(next);
  },e=>{
   if(!live)return;
   const next=fx.errorView(e,step);
   if(FINAL.has(next.kind))attempt.current(null);
   setState(next);
  });
  return ()=>{live=false};
 },[fixture,body,requestId]);
 const first=resumed?'recover':'start';
 React.useEffect(()=>{if(fixture)return send(first)},[fixture,send,first]);
 return [state,send];
}

function Flexible({req,account,fixture,onSaved,onDates,onBack,resume,onAttempt}){
 const sourceNote=fx.sourceNote(useResultSource());
 const u=resume?{destination:{text:resume.destination||'رحلتك'},when:{text:'نسترجع خطتك'},party:{text:'دون بحث جديد'}}:tr.understanding(req,account);
 const [state,send]=useFlexible(fixture,req,account,resume,onAttempt);
 const [saving,setSaving]=useState(null);
 const save=()=>{
  setSaving({busy:true});
  fixture.save(state.save).then(t=>onSaved({id:t.id,title:u.destination.text}),e=>setSaving(fx.errorView(e,'save')));
 };
 return <View style={s.gap16}>
  <Pressable accessibilityRole="button" onPress={onBack} style={s.back}><Txt style={{color:c.primary}}>→ الطلب</Txt></Pressable>
  <Txt weight="bold" style={s.title} accessibilityRole="header" aria-level={1}>{u.destination.text}</Txt>
  <Txt style={s.muted}>{`${u.when.text} · ${u.party.text}`}</Txt>
  {!fixture&&<Card style={s.gap}>
   <Txt weight="semibold">الخطة المرنة</Txt>
   <Txt style={s.muted}>اعتُمدت: المدن والليالي والترتيب، وأنسب فترة، وأبرز التجارب، ونطاق تكلفة تقديري، دون أسعار مؤكدة أو توفر.</Txt>
   <Banner tone="info" text="إعدادها يحتاج اتصالًا بالخادم؛ لم يُرسل شيء. يمكنك الآن تحديد التاريخين للبدء ببرنامج مؤرخ."/>
  </Card>}
  {state?.busy&&<ActivityIndicator color={c.primary} accessibilityLabel="نعدّ الخطة المرنة"/>}
  {state?.kind==='plan'&&sourceNote&&<Banner tone={sourceNote.tone} text={sourceNote.text}/>}
  {state?.kind==='plan'&&<FlexiblePlan view={state.view}/>}
  {state?.kind==='plan'&&<Button title={saving?.busy?'نحفظ…':'احفظ في رحلاتي'} disabled={!!saving?.busy} onPress={save}/>}
  {saving?.text&&<Banner tone="danger" text={saving.text}/>}
  {state?.kind==='clarification'&&<Card style={s.gap}>
   <Txt weight="semibold">نحتاج توضيحًا قبل الإعداد</Txt>
   {state.questions.map(q=><Txt key={q.field}>• {q.text}<Txt style={s.caption}>{` — ${q.reason}`}</Txt></Txt>)}
   <Button variant="outline" title="عدّل الطلب" onPress={onBack}/>
  </Card>}
  {state?.kind==='saved'&&<Banner tone="info" text="حُفظت هذه الخطة من قبل؛ تجدها في «رحلاتي»."/>}
  {state?.text&&state.kind!=='plan'&&<Banner tone={state.kind==='unknown'||state.kind==='missing'?'info':'danger'} text={state.text}/>}
  {(state?.kind==='unknown'||state?.recoverable)&&<Button variant="outline" title="استرجع الخطة" onPress={()=>send('recover')}/>}
  <Button variant={state?.kind==='plan'?'outline':'primary'} title="حدّد التاريخين" onPress={onDates}/>
 </View>;
}

function Hub({onRequest,arrivals,onStartFrom,onForward,onCancel}){
 const first=firstStartableArrival(arrivals);
 return <View style={s.gap16}>
  <Pressable accessibilityRole="button" onPress={onCancel} style={s.back}><Txt style={{color:c.primary}}>→ رحلاتي</Txt></Pressable>
  <Txt weight="bold" style={s.title} accessibilityRole="header" aria-level={1}>كيف تحب تبدأ؟</Txt>
  <Pressable accessibilityRole="button" onPress={onRequest} style={s.main}>
   <Txt weight="bold" style={{color:c.onHeader,fontSize:size.lg}}>{DOOR.destination.title}</Txt>
   <Txt style={{color:c.onHeader,fontSize:size.sm}}>{DOOR.destination.text}</Txt>
  </Pressable>
  {first&&onStartFrom?<Card style={s.gap}>
   <Txt weight="semibold">{first.title}</Txt>
   {first.text?<Txt style={s.caption}>{first.text}</Txt>:null}
   {first.review&&<Txt style={s.caption}>{first.review}</Txt>}
   <Button variant="outline" title="أكمل حوله" onPress={()=>onStartFrom(first.id)}/>
  </Card>:onForward&&<Button variant="outline" title={DOOR.booking.title} accessibilityHint="يفتح إعداد استقبال الحجوزات من بريدك" onPress={onForward}/>}
  <Card style={s.gap}><Txt weight="semibold">قريبًا</Txt><Txt style={s.caption}>{SOON}</Txt></Card>
 </View>;
}

// fixture: unified-fixture-client fixtureApi (#615), null offline; onSaved({id,title}) after the first save.
const firstStage=(resume,initialStage)=>{
 if(resume){return 'flexible'}
 return initialStage==='request'?'request':'hub';
};
// initialStage/initialDestination: «البداية» (v28) opens «لديّ وجهة» on the request, with what was typed there.
export default function TripStart({account=null,arrivals=[],onStartFrom,onForward,onDated,onCancel,fixture=null,onSaved=()=>{},now=Date.now(),initialRequest=null,localStart=null,initialStage='hub',initialDestination='',resume=null,onAttempt=()=>{}}){
 // resume: unified-fixture-client flexibleResume of the pending record (#320); onAttempt: the shell's pending.remember.
 const [field,setField]=useState(()=>{
  const text=initialRequest?.fields.destination?.value??initialDestination;
  return destinationState([],text,text.includes('،'));
 });
 const [req,setReq]=useState(()=>{
  const r=initialRequest??tr.newRequest({id:`start-${now}`,now});
  if(field.value===r.fields.destination?.value)return r;
  return tr.setField(r,'destination',field.value,'typed');
 });
 const [stage,setStage]=useState(()=>firstStage(resume,initialStage));
 const [error,setError]=useState(null);
 const base=useMemo(()=>nt.initialForm(),[]);
 const submit=()=>{
  if(localStart){localStart(req);return}
  setError(null);
  const h=tr.toNewTripForm(req,account,base,nt.MAX_DAYS);
  if(h.ok){
   const ages=tr.effective(req,account).ages?.value;
   onDated(ages?.length?{...h.form,childAges:ages}:h.form);
   return;
  }
  // #607: pressing «أعدّ رحلتي» sends the current inputs; the request carries that press as its consent.
  if(h.reason==='flexible'){setReq(r=>tr.grantConsent(r,account));setStage('flexible');return}
  setError(h.text);
 };
 const toDates=()=>{setReq(r=>tr.setField(r,'when',{mode:'dates',start:null,end:null},'typed'));setStage('request')};
 return <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
  {stage==='hub'&&<Hub onRequest={()=>setStage('request')} arrivals={arrivals} onStartFrom={onStartFrom} onForward={onForward} onCancel={onCancel}/>}
  {stage==='request'&&<>
   <Request field={field} onField={setField} req={req} account={account} setReq={setReq} onSubmit={submit} localStart={localStart} onBack={localStart?onCancel:()=>setStage('hub')}/>
   {error&&<Banner tone="danger" text={error}/>}
  </>}
  {stage==='flexible'&&<Flexible req={req} account={account} fixture={fixture} onSaved={onSaved} onDates={toDates} onBack={()=>setStage('request')} resume={resume} onAttempt={onAttempt}/>}
 </ScrollView>;
}

const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.lg,paddingBottom:120},
 gap:{gap:8},gap16:{gap:space.lg},head:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center',gap:8},
 back:{alignSelf:'flex-end',paddingVertical:6,minHeight:44,justifyContent:'center'},
 title:{fontSize:size.xl},muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
 understand:{gap:4,backgroundColor:c.primarySoft,borderColor:c.primary},
 suggested:{gap:4,padding:space.lg,borderRadius:16,backgroundColor:c.primarySoft,borderWidth:1,borderColor:c.primary},suggestedTag:{color:c.primary,fontSize:size.sm},
 line:{fontSize:size.lg,lineHeight:30},
 part:{color:c.primary,textDecorationLine:'underline',fontSize:size.lg},partMissing:{color:c.warnFg},
 src:{fontSize:size.xs,color:c.primary,backgroundColor:c.primarySoft,borderRadius:8,paddingHorizontal:8,paddingVertical:1,overflow:'hidden'},
 srcAssumed:{color:c.warnFg,backgroundColor:c.warnBg},
 input:{minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
 check:{minHeight:44,padding:12,borderRadius:12,borderWidth:1,borderColor:c.border,backgroundColor:c.surface,justifyContent:'center'},
 main:{minHeight:72,padding:space.lg,borderRadius:16,backgroundColor:c.primary,gap:4,justifyContent:'center'},
});
