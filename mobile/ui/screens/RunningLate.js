// «تأخرت؟» — re-plan the rest of today (issue #35). Location is entered by the traveler
// (place search), never read from GPS here; nothing is saved before «اعتمد».
import React,{useState} from 'react';
import {Pressable,ScrollView,StyleSheet,View} from 'react-native';
import {Banner,Button,Card,SectionHeader,Txt} from '../components';
import {Radio,StopSearch} from '../PlaceSearch';
const lm=require('../late-model.cjs');
const {color:c,space,size}=require('../tokens.cjs');

function Stops({rows,open,onOpen,onPick,onMode,locality,search}){
 return <View style={s.gap}>
  <SectionHeader title="المحطات المتبقية"/>
  <Txt style={s.muted}>أكّد مكان كل محطة واختر وسيلة الوصول إليها. المواعيد المحمية لا تتحرك.</Txt>
  {rows.map(r=><Card key={r.key} style={s.gap}>
   <View style={s.line}>
    <View style={{flex:1}}><Txt weight="semibold">{r.title}</Txt><Txt style={s.caption}>{r.label}{r.locked?' · محمي':''}</Txt></View>
    {r.chosen?<Txt style={{color:c.primary,fontSize:size.sm}}>✓ {r.chosen}</Txt>
     :open!==r.key&&<Button variant="outline" title="حدد المكان" onPress={()=>onOpen(r.key)}/>}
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
 const [form,setForm]=useState(()=>{try{return lm.active.initializeActive(template,day,now())}catch{return null}});
 const [chosen,setChosen]=useState({});
 const [current,setCurrent]=useState(null);// name of the confirmed current place
 const [open,setOpen]=useState(null);
 const [result,setResult]=useState(null);// {raw,view}
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 if(!form)return <View style={s.body}><Banner tone="info" text="إعادة ترتيب اليوم متاحة بعد بدايته وقبل نهايته."/><Button variant="quiet" title="رجوع" onPress={onCancel}/></View>;
 const history=lm.historyOptions(template,now());
 const ready=lm.readyOptions(day,now());
 const rows=lm.stopsView(template,form,chosen);
 const edit=fn=>{setResult(null);setError('');setForm(fn)};
 const pickStop=(r,p,name)=>{edit(f=>({...f,stops:{...f.stops,[r.key]:{...p,mode:f.stops[r.key]?.mode??'walk'}}}));setChosen(ch=>({...ch,[r.key]:{label:r.label,placeId:p.placeId,name}}));setOpen(null)};
 const pickCurrent=(p,name)=>{edit(f=>({...f,currentId:p.placeId,capturedAt:new Date(now()).toISOString()}));setCurrent(name);setOpen(null)};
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
   <Radio label="ما أنهيتموه" options={history} value={form.completedCount} onChange={n=>{edit(f=>lm.active.changeHistory(template,f,n,now()));setChosen({})}}/></View>}
  <View style={s.gap}><SectionHeader title="أين أنتم الآن؟"/>
   {current&&open!=='$current'?<View style={s.line}><Txt style={{flex:1,color:c.primary}}>✓ {current}</Txt><Button variant="quiet" title="غيّر" onPress={()=>setOpen('$current')}/></View>
    :<StopSearch label="" locality={locality} search={api.search} onPick={pickCurrent}/>}
   <Txt style={s.caption}>تكتبه بنفسك؛ لا نقرأ موقع الجهاز ولا نحفظ هذه النقطة. صلاحيته عشر دقائق.</Txt>
  </View>
  <View style={s.gap}><SectionHeader title="متى تكونون جاهزين للانطلاق؟"/>
   <Radio label="وقت الاستعداد" options={ready} value={form.ready} onChange={v=>edit(f=>({...f,ready:v}))}/></View>
  <Stops rows={rows} open={open} onOpen={setOpen} onPick={pickStop} onMode={(r,m)=>edit(f=>({...f,stops:{...f.stops,[r.key]:{...f.stops[r.key],mode:m}}}))} locality={locality} search={api.search}/>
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
