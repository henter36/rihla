// «اطلب الحجز عنّي» on the activity card (#196): terms form → exact-terms approval → status.
// Nothing is sent before «اعتمد وأرسل»; a venue's alternative always comes back to the traveler.
import React,{useState} from 'react';
import {StyleSheet,TextInput,View} from 'react-native';
import {Radio} from './PlaceSearch';
import {Stepper} from './screens/PreferenceEditor';
import {Banner,Button,Card,StatusPill,Txt} from './components';
const brm=require('./booking-request-model.cjs');
const f=require('./format.cjs');
const {color:c,size}=require('./tokens.cjs');

const PILL={ok:'success',warn:'warn',neutral:'neutral'};
const variantOf=ch=>{
 if(ch.primary)return 'primary';
 return ch.id==='cancel'?'quiet':'outline';
};
function Lines({lines}){
 return <View style={s.lines}>{lines.map(l=><View key={l.label} style={s.line}>
  <Txt style={s.caption}>{l.label}</Txt><Txt weight="semibold" style={s.value}>{l.value}</Txt></View>)}</View>;
}

export function Messages({view}){
 return <View style={s.gap}>
  {view.empty?<Txt style={s.caption}>{view.empty}</Txt>:null}
  {view.items.map(m=><View key={m.id} style={s.message}>
   <View style={s.head}><Txt weight="semibold">{m.title}</Txt><Txt style={s.caption}>{m.when}</Txt></View>
   {m.subject?<Txt style={s.caption}>{m.subject}</Txt>:null}
   <Txt selectable style={[s.mail,m.rtl?s.rtl:s.ltr]}>{m.text}</Txt>
  </View>)}
  {view.items.length?<Txt style={s.caption}>{view.note}</Txt>:null}
 </View>;
}

export function RequestCard({card,busy,onChoice,messages,onRead}){
 return <View style={s.gap}>
  <View style={s.head}><Txt weight="bold">طلب حجز عنك</Txt><StatusPill label={card.label} tone={PILL[card.tone]}/></View>
  <Lines lines={card.lines}/>
  {card.text?<Txt>{card.text}</Txt>:null}
  {card.notes.map(n=><Banner key={n} tone="info" text={n}/>)}
  {card.read&&!messages&&onRead?<Button title={card.read} variant="outline" disabled={busy} onPress={onRead}/>:null}
  {messages?<Messages view={messages}/>:null}
  {card.choices.length>0&&<View style={s.gap}>{card.choices.map(ch=>
   <Button key={ch.id} title={ch.label} variant={variantOf(ch)} disabled={busy} onPress={()=>onChoice(ch.id)}/>)}</View>}
 </View>;
}

export function RequestForm({form,onChange,onSubmit,onBack,busy,error}){
 const set=patch=>onChange({...form,...patch});
 return <View style={s.gap}>
  <Txt weight="bold">{form.basedOnRequestId?'راجع الشروط الجديدة':'اطلب الحجز عنّي'}</Txt>
  <Txt style={s.caption}>{`${form.serviceName} · ${f.dayDate(form.date)}`}</Txt>
  <Stepper label="الوقت المفضّل" value={form.minute} min={0} max={1425} step={15} format={f.clock} onChange={minute=>set({minute})}/>
  <Radio label="المرونة في الوقت" options={brm.FLEX.map(o=>({value:o.id,label:o.label}))} value={form.flex} onChange={flex=>set({flex})}/>
  <Stepper label="عدد الأشخاص" value={form.party} min={1} max={20} onChange={party=>set({party})}/>
  <View style={s.gap}>
   <Txt weight="semibold">{`أقصى سعر إجمالي تقبله (${brm.currencyLabel(form.currency)})`}</Txt>
   <TextInput accessibilityLabel="أقصى سعر إجمالي" inputMode="decimal" keyboardType="decimal-pad" value={form.price} onChangeText={price=>set({price})} style={s.input}/>
   <Txt style={s.caption}>لن نوافق عنك على سعر أعلى؛ أي رد خارج شروطك يعود إليك.</Txt>
  </View>
  {error?<Banner tone="danger" text={error}/>:null}
  <Button title="راجع الطلب" disabled={busy} onPress={onSubmit}/>
  <Button title="رجوع" variant="quiet" disabled={busy} onPress={onBack}/>
 </View>;
}

export function ApprovalPanel({view,busy,error,onApprove,onBack}){
 return <View style={s.gap}>
  <Txt weight="bold">{view.title}</Txt>
  <Lines lines={view.lines}/>
  <View style={s.gap}>{view.promises.map(p=><Txt key={p} style={s.promise}>{`• ${p}`}</Txt>)}</View>
  {error?<Banner tone="danger" text={error}/>:null}
  <Button title={view.cta} accessibilityHint="يرسل بريدًا واحدًا للمكان بهذه الشروط" disabled={busy} onPress={onApprove}/>
  <Button title="عدّل الشروط" variant="outline" disabled={busy} onPress={onBack}/>
 </View>;
}

// mode: card (status or entry) → form → approve(request). api: create/approve/cancel (AppShell).
export function BookingRequestBlock({list,activityId,item,day,api,onChanged}){
 const [mode,setMode]=useState({kind:'card'}),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [messages,setMessages]=useState(null);// {id,view}
 const block=brm.activityBooking(list,activityId);
 if(!block)return null;
 const run=async(fn,next)=>{
  setBusy(true);setError('');
  try{const r=await fn();setMode(next(r));onChanged?.()}catch(e){setError(brm.bookingError(e))}finally{setBusy(false)}
 };
 const read=id=>{
  setBusy(true);setError('');
  api.messages(id).then(m=>setMessages({id,view:brm.messagesView(m)})).catch(e=>setError(brm.bookingError(e))).finally(()=>setBusy(false));
 };
 const openForm=from=>{setError('');setMode({kind:'form',form:brm.initialForm({list,activityId,item,day,from})})};
 // «عدّل الشروط»: the unsent draft is closed first, so there is never a second live draft.
 const editDraft=m=>{
  const form=m.form??brm.initialForm({list,activityId,item,day,from:m.request});
  return run(()=>api.cancel(m.request.id,m.request.revision),()=>({kind:'form',form}));
 };
 const submit=()=>{
  const built=brm.buildCreate(mode.form,list.tripRevision);
  if(built.error){setError(built.error);return}
  void run(()=>api.create(built.body),r=>({kind:'approve',request:r,form:mode.form}));
 };
 const choose=id=>{
  const card=block.card;
  if(id==='approve')return setMode({kind:'approve',request:list.items.find(r=>r.id===card.id)});
  if(id==='cancel')return run(()=>api.cancel(card.id,card.revision),()=>({kind:'card'}));
  if(id==='accept')return openForm(card.alternative);
  const current=list.items.find(r=>r.id===card.id);
  return openForm({date:current.date,minute:current.minute,party:current.party,maxPrice:current.maxPrice,basedOnRequestId:id==='other'&&current.status==='declined'?null:current.id});
 };
 let body;
 if(mode.kind==='form')body=<RequestForm form={mode.form} onChange={form=>{setError('');setMode(m=>({...m,form}))}} onSubmit={submit} onBack={()=>setMode({kind:'card'})} busy={busy} error={error}/>;
 else if(mode.kind==='approve')body=<ApprovalPanel view={brm.approvalView(mode.request)} busy={busy} error={error}
  onApprove={()=>run(()=>api.approve(mode.request.id,mode.request.revision),()=>({kind:'card'}))}
  onBack={()=>editDraft(mode)}/>;
 else if(block.state==='request')body=<><RequestCard card={block.card} busy={busy} onChoice={choose} messages={messages?.id===block.card.id?messages.view:null} onRead={api.messages?()=>read(block.card.id):null}/>{error?<Banner tone="danger" text={error}/>:null}</>;
 else body=<View style={s.gap}><Txt weight="bold">{block.title}</Txt><Txt style={s.caption}>{block.note}</Txt>
  <Button title={block.title} variant="outline" onPress={()=>openForm(null)}/></View>;
 return <Card style={s.gap}>{body}{list.note?<Txt style={s.caption}>{list.note}</Txt>:null}</Card>;
}

const s=StyleSheet.create({
 gap:{gap:10},
 head:{flexDirection:'row-reverse',justifyContent:'space-between',alignItems:'center',gap:8},
 lines:{gap:6},
 line:{flexDirection:'row-reverse',justifyContent:'space-between',gap:12},
 value:{flexShrink:1,textAlign:'left'},
 caption:{color:c.muted,fontSize:size.sm},
 promise:{fontSize:size.sm},
 message:{gap:6,padding:12,borderRadius:10,backgroundColor:c.bg},
 mail:{fontSize:size.sm,lineHeight:22},ltr:{writingDirection:'ltr',textAlign:'left'},rtl:{writingDirection:'rtl',textAlign:'right'},
 input:{minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
});
