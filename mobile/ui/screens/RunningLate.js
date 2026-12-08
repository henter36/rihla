// «تأخرت؟» — re-plan the rest of today (issue #35). Rihla fills the remaining stops' places and
// assumes the traveler is at the last finished visit (or the day's base); the device location is
// one optional tap. Everything shown can be changed; nothing is saved before «اعتمد».
import React,{useEffect,useRef,useState} from 'react';
import {Pressable,ScrollView,StyleSheet,View} from 'react-native';
import {Banner,Button,Card,SectionHeader,Txt} from '../components';
import {Radio,StopSearch} from '../PlaceSearch';
import LocationCapture from '../../LocationCapture';
import {useFixture} from '../fixture-context';
const lm=require('../late-model.cjs');
const {color:c,space,size}=require('../tokens.cjs');

function Stops({rows,open,onOpen,onPick,onMode,locality,search}){
 return <View style={s.gap}>
  <SectionHeader title="المحطات المتبقية"/>
  <Txt style={s.muted}>جهّزنا أماكن المحطات؛ غيّر ما تريد. المواعيد المحمية لا تتحرك.</Txt>
  {rows.map(r=><Card key={r.key} style={s.gap}>
   <View style={s.line}>
    <View style={{flex:1}}><Txt weight="semibold">{r.title}</Txt><Txt style={s.caption}>{r.label}{r.locked?' · محمي':''}</Txt></View>
    {r.chosen&&<Txt style={{color:c.primary,fontSize:size.sm}}>✓ {r.chosen}</Txt>}
    {open!==r.key&&<Button variant={r.chosen?'quiet':'outline'} title={r.chosen?'غيّر':'حدد المكان'} onPress={()=>onOpen(r.key)}/>}
   </View>
   {!r.chosen&&r.reuse&&open!==r.key&&<Button variant="quiet" title={`نفس المكان: ${r.reuse.name}`} onPress={()=>onPick(r,{placeId:r.reuse.placeId,confirmed:true},r.reuse.name)}/>}
   {open===r.key&&<StopSearch label={r.label} locality={locality} search={search} onPick={(p,name)=>onPick(r,p,name)}/>}
   {r.chosen&&<Radio label={`وسيلة الوصول إلى ${r.title}`} options={[{value:'walk',label:lm.MODE.walk},{value:'transit',label:lm.MODE.transit}]} value={r.mode} onChange={m=>onMode(r,m)}/>}
  </Card>)}
 </View>;
}

function Result({view,busy,onSkip}){
 if(view.state==='blocked')return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>لا يتسع ما بقي بهذا الترتيب</Txt>
  {view.issues.map(t=><Banner key={t} tone="danger" text={t}/>)}
  {view.skips.length>0&&<Txt style={s.muted}>يمكنك تجاوز نشاط مرن ثم نعيد الحساب. لا نتجاوز شيئًا دون موافقتك.</Txt>}
  {view.skips.map(o=><Button key={o.activityId} variant="outline" title={o.label} disabled={busy} onPress={()=>onSkip(o.activityId)}/>)}
  {view.note&&<Txt style={s.caption}>{view.note}</Txt>}
 </Card>;
 return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>بقية اليوم بعد التعديل</Txt>
  {view.changes.length===0&&<Txt>لا تتغير المواعيد؛ الوقت يكفي.</Txt>}
  {view.changes.map(t=><Txt key={t}>• {t}</Txt>)}
  {view.skipped.length>0&&<Banner text={`سيُتجاوز: ${view.skipped.join('، ')}. يبقى في سجل اليوم ولا يُلغى أي حجز.`}/>}
  {view.legs.map(t=><Txt key={t} style={s.muted}>{t}</Txt>)}
  <Txt style={s.caption}>{view.note}</Txt>
 </Card>;
}

export default function RunningLate({template,day,locality,api,now,onDone,onCancel}){
 const fixture=useFixture();
 // Finished visits are assumed from the schedule; the traveler corrects them below.
 const [start]=useState(()=>{try{return lm.scheduleHistory(template,lm.active.initializeActive(template,day,now()),now())}catch{return {form:null,assumed:null}}});
 const [form,setForm]=useState(start.form);
 const [doneAssumed,setDoneAssumed]=useState(start.assumed);
 const [chosen,setChosen]=useState({});
 const [current,setCurrent]=useState(null);// name of the confirmed current place
 const [open,setOpen]=useState(null);
 const [result,setResult]=useState(null);// {raw,view}
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[assumed,setAssumed]=useState(false),[preparing,setPreparing]=useState(false);
 const known=useRef(new Map());
 // Set once the traveler chooses a place or a device reading; a late preparation never overrides it.
 const own=useRef(false);
 // Prepare places whenever the finished visits change: remaining stops by their labels, and the
 // current place as the last finished visit (or the day's base). Labels with no result stay open.
 const completed=form?.completedCount;
 const prepare=useRef(null);
 prepare.current=()=>{
  if(!form)return;
  let live=true;
  setPreparing(true);
  lm.prepareLate(template,form,locality,api.search,known.current,day).then(p=>{
   if(!live)return;
   known.current=p.known;
   const at=new Date(now()).toISOString();
   const assume=p.current&&!own.current;
   setForm(f=>{
    const stops={...f.stops};
    for(const [k,v] of Object.entries(p.stops))if(!stops[k]?.confirmed)stops[k]={...v,mode:stops[k]?.mode??'walk'};
    return assume&&!f.currentId&&!f.currentFix?{...f,stops,currentId:p.current.placeId,capturedAt:at}:{...f,stops};
   });
   setChosen(ch=>({...p.chosen,...ch}));
   if(assume){setCurrent(p.current.name);setAssumed(true)}
  }).catch(()=>{}).finally(()=>live&&setPreparing(false));
  return ()=>{live=false};
 };
 useEffect(()=>prepare.current(),[completed]);
 if(!form)return <View style={s.body}><Banner tone="info" text="إعادة ترتيب اليوم متاحة بعد بدايته وقبل نهايته."/><Button variant="quiet" title="رجوع" onPress={onCancel}/></View>;
 const history=lm.historyOptions(template,now());
 const ready=lm.readyOptions(day,now());
 const rows=lm.stopsView(template,form,chosen);
 const edit=fn=>{setResult(null);setError('');setForm(fn)};
 const pickStop=(r,p,name)=>{edit(f=>({...f,stops:{...f.stops,[r.key]:{...p,mode:f.stops[r.key]?.mode??'walk'}}}));setChosen(ch=>({...ch,[r.key]:{label:r.label,placeId:p.placeId,name}}));setOpen(null)};
 const pickCurrent=(p,name)=>{own.current=true;edit(f=>({...f,currentId:p.placeId,currentFix:null,capturedAt:new Date(now()).toISOString()}));setCurrent(name);setAssumed(false);setOpen(null)};
 // One device reading, sent only when the rest of the day is calculated; never stored.
 const useFix=fix=>{own.current=true;edit(f=>({...f,currentId:'',currentFix:fix,capturedAt:fix.capturedAt}));setCurrent('موقعي الحالي');setAssumed(false);setOpen(null)};
 // A reading invalidated (app to background, a new reading started) is dropped with any result built on it.
 const dropFix=()=>{setForm(lm.dropFix);setResult(null);setCurrent(c=>c==='موقعي الحالي'?null:c)};
 const send=next=>{
  let body;
  try{body=lm.active.buildActive(template,day,next,now())}catch(e){setError(e.message);return}
  setBusy(true);setError('');
  api.preview(body).then(r=>setResult({raw:r,view:lm.resultView(r,template)}))
   .catch(e=>{
    if(e.body?.status==='active_replan_blocked'){setResult({raw:e.body,view:lm.resultView(e.body,template)});return}
    setError(lm.lateError(e));
   }).finally(()=>setBusy(false));
 };
 const skip=id=>{const next=lm.active.toggleSkip(template,form,id);setForm(next);send(next)};
 const approve=()=>{
  let body;
  try{body=lm.active.activeApproval(template,result.raw,true,now())}catch(e){setError(e.message);return}
  setBusy(true);
  api.approve(body).then(()=>onDone('رُتّبت بقية اليوم.')).catch(e=>setError(lm.lateError(e))).finally(()=>setBusy(false));
 };
 return <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
  <View style={s.head}>
   <Pressable accessibilityRole="button" accessibilityLabel="رجوع إلى الآن" onPress={onCancel} style={s.back}><Txt style={{color:c.primary}}>→ الآن</Txt></Pressable>
   <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>تأخرتم؟ نرتّب بقية اليوم</Txt>
   <Txt style={s.muted}>نحسب الانتقالات المتبقية فقط. لا تتحرك الحجوزات ولا المواعيد المثبتة، ولا يتغير شيء قبل أن تعتمد.</Txt>
  </View>
  {error!==''&&<Banner tone="danger" text={error}/>}
  {history.length>1&&<View style={s.gap}><SectionHeader title="ما الذي أنهيتموه؟"/>
   <Radio label="ما أنهيتموه" options={history} value={form.completedCount} onChange={n=>{edit(f=>({...lm.active.changeHistory(template,f,n,now()),...(assumed?{currentId:'',capturedAt:null}:{})}));setChosen({});setDoneAssumed(null)}}/>
   {doneAssumed&&<Txt style={s.caption}>{lm.ASSUMED_DONE(doneAssumed)}</Txt>}</View>}
  <View style={s.gap}><SectionHeader title="أين أنتم الآن؟"/>
   {current&&open!=='$current'?<View style={s.line}><Txt style={{flex:1,color:c.primary}}>✓ {current}</Txt><Button variant="quiet" title="غيّر" onPress={()=>setOpen('$current')}/></View>
    :<StopSearch label="" locality={locality} search={api.search} onPick={pickCurrent}/>}
   {assumed&&open!=='$current'&&<Txt style={s.caption}>افترضنا أنكم هنا: في آخر ما أنهيتموه، أو في مبيت اليوم إن لم تنهوا شيئًا. إن لم يكن كذلك غيّره أو استخدم موقع الجهاز.</Txt>}
   <LocationCapture purpose="active" fixture={fixture} Button={Button} disabled={busy} onCapture={useFix} onInvalidate={dropFix}/>
   <Txt style={s.caption}>{lm.CURRENT_NOTE}</Txt>
  </View>
  <View style={s.gap}><SectionHeader title="متى تكونون جاهزين للانطلاق؟"/>
   <Radio label="وقت الاستعداد" options={ready} value={form.ready} onChange={v=>edit(f=>({...f,ready:v}))}/></View>
  <Stops rows={rows} open={open} onOpen={setOpen} onPick={pickStop} onMode={(r,m)=>edit(f=>({...f,stops:{...f.stops,[r.key]:{...f.stops[r.key],mode:m}}}))} locality={locality} search={api.search}/>
  {preparing&&<Txt style={s.muted} accessibilityLiveRegion="polite">نجهّز أماكن المحطات…</Txt>}
  {result&&<Result view={result.view} busy={busy} onSkip={skip}/>}
  {result?.view.state==='ready'
   ?<Button title={busy?'جارٍ الحفظ…':'اعتمد الترتيب الجديد'} disabled={busy} onPress={approve}/>
   :<Button title={busy?'جارٍ الحساب…':'احسب بقية اليوم'} disabled={busy||!current||rows.some(r=>!r.chosen)} onPress={()=>send(form)}/>}
  <Button variant="quiet" title="إلغاء دون تغيير" onPress={onCancel}/>
 </ScrollView>;
}
const s=StyleSheet.create({
 body:{padding:space.lg,gap:space.lg,paddingBottom:120},
 head:{gap:6},back:{alignSelf:'flex-end',paddingVertical:6,minHeight:44,justifyContent:'center'},
 gap:{gap:8},line:{flexDirection:'row-reverse',alignItems:'center',gap:8},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
});
