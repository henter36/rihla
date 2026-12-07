// «حجوزاتي» — #310. The trip's bookings in one list; record a change or a cancellation the provider
// reported, see its effect on the day, then «اعتمد». Nothing is sent to any provider.
import React,{useState} from 'react';
import {ScrollView,TextInput,View} from 'react-native';
import {Banner,Button,Card,StatusPill,Txt} from '../components';
import {Radio} from '../PlaceSearch';
import {FlowActions,FlowHeader,flow as s} from '../FlowParts';
const bm=require('../bookings-model.cjs');
const fm=require('../fixed-model.cjs');
const {color:c}=require('../tokens.cjs');

function durations(current){
 const list=fm.DURATIONS;
 return list.some(d=>d.value===current)?list:[{value:current,label:`${current} دقيقة (الحالية)`},...list];
}

function Service({v,onUpdate,onCancel}){
 return <View style={s.gap}>
  <View style={s.row}>
   <View style={{flex:1,minWidth:0}}>
    <Txt weight="semibold">{v.title}</Txt>
    {v.when&&<Txt style={s.caption}>{v.when}{v.place?` · ${v.place}`:''}</Txt>}
    {v.source?<Txt style={s.caption}>{v.source}</Txt>:null}
   </View>
   <StatusPill label={v.status} tone={v.tone}/>
  </View>
  {v.reason&&<Txt style={s.caption}>{v.reason}</Txt>}
  {(v.canUpdate||v.canCancel)&&<View style={s.row}>
   {v.canUpdate&&<Button flex variant="outline" title="سجّل تعديلًا" accessibilityHint={`تغيّر موعد ${v.title} كما أبلغك المزوّد`} onPress={()=>onUpdate(v.activityId)}/>}
   {v.canCancel&&<Button flex variant="quiet" title={v.cancelLabel} accessibilityHint={`يُزال ${v.title} من برنامجك بعد المراجعة`} onPress={()=>onCancel(v)}/>}
  </View>}
 </View>;
}

function Review({view,busy,cancel,onAccept,onBack}){
 return <Card style={s.gap}>
  {view.lines.map(l=><Txt key={l}>{l}</Txt>)}
  {view.issues.map(i=><Banner key={i.key} tone="danger" text={i.text}/>)}
  <Banner tone={cancel?'warn':'info'} text={view.note}/>
  <View style={s.row}>
   {view.canAccept&&<Button flex title={busy?'جارٍ الحفظ…':'اعتمد'} disabled={busy} onPress={onAccept}/>}
   <Button flex variant="quiet" title="رجوع" onPress={onBack}/>
  </View>
 </Card>;
}

export default function BookingsScreen({model,api,onDone,onCancel}){
 const [edit,setEdit]=useState(null);// the service being changed or cancelled, its form and its preview
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const view=bm.listView(model);
 const preview=r=>{
  if(r.error){setError(r.error);return}
  setBusy(true);setError('');
  api.preview(r.body).then(p=>setEdit(e=>e&&{...e,preview:p})).catch(e=>setError(fm.savedError(e))).finally(()=>setBusy(false));
 };
 const startUpdate=activityId=>{setError('');setEdit({activityId,cancel:false,form:bm.updateForm(model,activityId),preview:null})};
 const startCancel=v=>{
  setEdit({activityId:v.activityId,title:v.title,cancel:true,manual:v.manual,preview:null});
  preview(bm.cancelRequest(model,v.activityId));
 };
 const accept=()=>{
  const body=fm.savedAccept(model,edit.preview);
  if(!body){setError('راجع التغيير من جديد قبل الاعتماد.');setEdit(e=>({...e,preview:null}));return}
  setBusy(true);setError('');
  api.accept(body).then(()=>onDone(edit.cancel?'سُجّل الإلغاء في رحلتك. لم يُلغَ شيء عند المزوّد.':'سُجّل التعديل في رحلتك.'))
   .catch(e=>{setError(fm.savedError(e));setEdit(x=>x&&{...x,preview:null});setBusy(false)});
 };
 const setForm=(k,v)=>setEdit(e=>({...e,form:{...e.form,[k]:v},preview:null}));
 return <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
  <FlowHeader subtitle="حجوزات هذه الرحلة، ما وصل من بريدك وما أدخلته." onCancel={onCancel}>
   <Txt weight="bold" style={s.h1} accessibilityRole="header" aria-level={1}>حجوزاتي</Txt>
  </FlowHeader>
  {error!==''&&<Banner tone="danger" text={error}/>}
  {!!edit?.preview&&<Review view={bm.changePreviewView(model,edit.preview,edit.manual)} busy={busy} cancel={edit.cancel} onAccept={accept} onBack={()=>setEdit(null)}/>}
  {edit&&!edit.cancel&&!edit.preview&&<Card style={s.gap}>
   <Txt weight="semibold">الموعد الجديد كما أبلغك المزوّد</Txt>
   <Radio label="اليوم" options={fm.savedDayOptions(model)} value={edit.form.dayId} onChange={v=>setForm('dayId',v)}/>
   <Txt weight="semibold">الوقت</Txt>
   <TextInput accessibilityLabel="الوقت" placeholder="16:30" placeholderTextColor={c.muted} value={edit.form.start} onChangeText={v=>setForm('start',v)} style={s.input}/>
   <Txt weight="semibold">المدة</Txt>
   <Radio label="المدة" options={durations(edit.form.duration)} value={edit.form.duration} onChange={v=>setForm('duration',v)}/>
   <FlowActions title="راجع أثره على اليوم" busy={busy} onReview={()=>preview(bm.updateRequest(model,edit.activityId,edit.form))} onCancel={()=>setEdit(null)}/>
  </Card>}
  {!edit&&<>
   {view.empty?<Card><Txt>{view.empty}</Txt></Card>:null}
   {view.bookings.map(b=><Card key={b.id} style={s.gap}>
    <Txt style={s.caption}>{b.heading}</Txt>
    {b.services.map(v=><Service key={v.key} v={v} onUpdate={startUpdate} onCancel={startCancel}/>)}
   </Card>)}
   <Txt style={s.caption}>{view.note}</Txt>
  </>}
 </ScrollView>;
}
