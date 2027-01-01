// «رحلة جديدة» (#34, #113): basics → AI draft → route review → approval → the saved trip.
// Nothing is saved before /approve; the draft is private and expires on the server.
import React,{useEffect,useRef,useState} from 'react';
import {ActivityIndicator,Pressable,ScrollView,StyleSheet,TextInput,View} from 'react-native';
import {Banner,Button,Card,SectionHeader,Txt} from '../components';
import {DatePicker,TimePicker} from '../Pickers';
import {Stepper} from './PreferenceEditor';
const f=require('../format.cjs');
const pm=require('../picker-model.cjs');
import {Radio} from '../PlaceSearch';
import {RouteStep} from './EditFlow';
import RequestChoices from '../RequestChoices';
import {PreviewFields,PreviewAction,WindowFields} from '../TravelerPreview';
import PartialDraft from './PartialDraft';
import {TravelDates} from '../TripChoices';
const {needsPeriod,range}=require('../general-entry.cjs');
import {VisitMediaContext} from '../VisitCover';
import GeneralDecision from '../GeneralDecision';
import ReferencePlan from '../ReferencePlan';
const nt=require('../new-trip-model.cjs');
const {modeChoices,travelFields}=require('../traveler-case.cjs');
const {pointChoices,changeBase}=require('../day-base.cjs');
const gj=require('../generation-job.cjs');
const {pilotStatusText,pilotWaitView}=require('../operator-recovery.cjs');
const gf=require('../../generation-form.cjs');
const em=require('../edit-model.cjs');
const ap=require('../auto-places.cjs');
const am=require('../auto-mode.cjs');
const fm=require('../fixed-model.cjs');
const rv=require('../reference-plan-view.cjs');
const {recoverWholeSave,recoverDaySave,uncertainWholeSave}=require('../program-refresh.cjs');
const {savedRevision}=require('../whole-journey.cjs');
const {color:c,space,size}=require('../tokens.cjs');

function Chips({options,values,onToggle,label}){
 return <View style={s.wrap} accessibilityLabel={label}>
  {options.map(o=>{const on=values.includes(o.value);return <Pressable key={o.value} accessibilityRole="checkbox" accessibilityState={{checked:on}} aria-checked={on} onPress={()=>onToggle(o.value)} style={[s.chip,on&&s.chipOn]}>
   <Txt weight={on?'semibold':'regular'} style={{color:on?c.primary:c.text}}>{o.label}</Txt></Pressable>})}
 </View>;
}

function Field({label,value,onChange,placeholder,hint,multiline=false}){
 return <View style={s.gap}>
  <Txt weight="semibold">{label}</Txt>
  <TextInput accessibilityLabel={label} placeholder={placeholder} placeholderTextColor="#657069" value={value} onChangeText={onChange} multiline={multiline} style={[s.input,multiline&&{minHeight:96,textAlignVertical:"top"}]}/>
  {hint&&<Txt style={s.caption}>{hint}</Txt>}
 </View>;
}

// «مواعيد ثابتة» (#309): placed as given, never moved by Rihla.
function FixedAppointments({form,onChange}){
 const [draft,setDraft]=useState(null),[error,setError]=useState('');
 const view=fm.listView(form);
 const set=(k,v)=>{setDraft(d=>({...d,[k]:v}));setError('')};
 const save=()=>{
  const problem=fm.check(form,draft);
  if(problem){setError(problem);return}
  onChange(fm.add(form,draft));setDraft(null);setError('');
 };
 return <View style={s.gap}>
  <Txt weight="semibold">مواعيد ثابتة</Txt>
  <Txt style={s.caption}>حجز أو موعد لا يتغير، مثل عرض أو اجتماع أو مطعم محجوز. {view.note}</Txt>
  {view.items.map(i=><Card key={i.key} style={s.fixedRow}>
   <View style={{flex:1,minWidth:0}}>
    <Txt weight="semibold">{i.title}</Txt>
    <Txt style={s.caption}>{i.when} · {i.place}</Txt>
    {i.reviewBookingTime&&<Txt weight="semibold" style={[s.caption,s.warn]}>وقت مقترح · يحتاج مراجعة</Txt>}
    {i.outside&&<Txt style={{color:c.dangerFg,fontSize:size.sm}}>{i.outside}</Txt>}
   </View>
   <Button variant="quiet" title="احذفه" accessibilityHint={`يحذف الموعد الثابت ${i.title}`} onPress={()=>onChange({...fm.remove(form,i.index),appointmentZone:!form.previewOnly&&form.fixed.length===1?undefined:form.appointmentZone})}/>
  </Card>)}
  {draft?<Card style={s.gap}>
   <Field label="اسم الموعد" value={draft.title} onChange={v=>set('title',v)} placeholder="مثال: عرض الدراويش"/>
   <Field label="المكان" value={draft.place} onChange={v=>set('place',v)} placeholder="اسم المكان أو العنوان العام"/>
   <Txt weight="semibold">اليوم</Txt>
   <Radio label="يوم الموعد" options={fm.dayOptions(form)} value={draft.date} onChange={v=>set('date',v)}/>
   <TimePicker label="الوقت" value={draft.start} onChange={v=>set('start',v)}/>
   <Txt weight="semibold">المدة</Txt>
   <Radio label="مدة الموعد" options={fm.DURATIONS} value={draft.duration} onChange={v=>set('duration',v)}/>
   {error!==''&&<Banner tone="danger" text={error}/>}
   <View style={s.row}>
    <Button flex title="أضفه" onPress={save}/>
    <Button flex variant="quiet" title="إلغاء" onPress={()=>{setDraft(null);setError('')}}/>
   </View>
  </Card>:view.canAdd&&<Button variant="outline" title="+ أضف موعدًا ثابتًا" onPress={()=>setDraft(fm.blank(form))}/>}
 </View>;
}

// «تفاصيل إضافية» (owner, 11 Dec): everything the model can decide or that only some trips
// have stays optional and folded. It opens by itself when something in it was already set.
const automaticChoice={value:'',label:'يختار النموذج'};
const mobilityChoices=[{value:'walk',label:em.MODE.walk},{value:'transit',label:em.MODE.transit}];
function MoreDetails({form,onChange}){
 const paceKey=form.wholeJourney?'wholePace':'pace';
 const modeKey=form.wholeJourney?'wholeMode':'mode';
 const set=(k,v)=>onChange({...form,[k]:v,manual:{...form.manual,[k]:true}});
 const touched=!!form.travelModes?.length||!!form.wholePace||!!form.wholeMode||(form.fixed??[]).length>0||form.interests.length>0||form.pace!=='balanced'||form.mode!=='walk'||form.start!=='09:00'||form.end!=='20:00';
 const [open,setOpen]=useState(touched);
 return <View style={s.gap}>
  <Pressable accessibilityRole="button" accessibilityState={{expanded:open}} aria-expanded={open} onPress={()=>setOpen(x=>!x)} style={s.more}>
   <Txt weight="semibold" style={{color:c.primary}}>{open?'إخفاء التفاصيل الإضافية':'تفاصيل إضافية (اختياري)'}</Txt>
   {!open&&<Txt style={s.caption}>الاهتمامات، وإيقاع اليوم، والتنقل، وساعات اليوم، والمواعيد الثابتة. يقترحها البرنامج إن تركتها.</Txt>}
  </Pressable>
  {open&&<>
   {form.choices&&<>
    <Field label="الميزانية المستهدفة للرحلة كاملة" value={form.budget??''} onChange={v=>set('budget',v)}/>
    {!!form.budget&&<Radio label="العملة" options={['ريال سعودي','يورو','دولار أمريكي','درهم إماراتي','جنيه إسترليني'].map((label,i)=>({label,value:['SAR','EUR','USD','AED','GBP'][i]}))} value={form.currency??''} onChange={v=>set('currency',v)}/>}
    <Field label="مدينة الوصول النهائية عند العودة" value={form.returnCity??''} onChange={v=>set('returnCity',v)}/>
    <Field label="المبيت (اختياري)" value={form.basePlace} onChange={v=>set('basePlace',v)}/>
    {!!form.origin?.trim()&&<Field label="دولة المغادرة" value={form.originCountry??''} onChange={v=>set('originCountry',v)}/>}
    {((form.startDate&&form.lastDate)||form.arrival||form.departure)&&<>
     <WindowFields Field={Field} label="الوصول" date={form.startDate} value={form.arrival} onChange={v=>set('arrival',v)}/>
     <WindowFields Field={Field} label="المغادرة" date={form.lastDate} value={form.departure} onChange={v=>set('departure',v)}/>
     <Button variant="outline" title={form.dateLineCrossing?'إلغاء عبور خط التاريخ الدولي':'أعبر خط التاريخ الدولي'} onPress={()=>set('dateLineCrossing',form.dateLineCrossing?undefined:true)}/>
    </>}
   </>}
   <Txt weight="semibold">ما يهمك؟</Txt>
   <Chips label="الاهتمامات" options={nt.INTERESTS} values={form.interests} onToggle={v=>set('interests',form.interests.includes(v)?form.interests.filter(x=>x!==v):[...form.interests,v])}/>
   <Txt weight="semibold">إيقاع اليوم</Txt>
   <Radio label="إيقاع اليوم" options={form.wholeJourney?[automaticChoice,...nt.PACES]:nt.PACES} value={form[paceKey]??''} onChange={v=>set(paceKey,v)}/>
   <Txt weight="semibold">التنقل</Txt>
   {form.travelerCase||form.previewOnly?<Chips label="وسائل التنقل" options={form.previewOnly?[...modeChoices,{value:'flight',label:'طيران'}]:modeChoices} values={form.travelModes??[]}
    onToggle={v=>set('travelModes',form.travelModes?.includes(v)?form.travelModes.filter(x=>x!==v):[...(form.travelModes??[]),v])}/>:
   <Radio label="التنقل" options={form.wholeJourney?[automaticChoice,...mobilityChoices]:mobilityChoices} value={form[modeKey]??''} onChange={v=>set(modeKey,v)}/> }
   {form.choices?<DayHours form={form} onChange={onChange}/>:<>
    <DayHours form={form} onChange={onChange}/>
    <FixedAppointments form={form} onChange={onChange}/>
   </>}
   {form.wholeJourney&&!form.previewOnly&&form.fixed?.length>0&&<>
    <Txt weight="semibold">توقيت المواعيد الثابتة</Txt>
    <Txt style={s.caption}>اختر التوقيت إذا كانت جميع مواعيدك في المنطقة الزمنية نفسها.</Txt>
    <Radio label="توقيت المواعيد الثابتة" options={[{value:'',label:'غير محدد'},...nt.ZONES.map(z=>({...z,label:z.label+' · '+z.value.split('/').at(-1).replaceAll('_',' ')}))]} value={form.appointmentZone??''} onChange={v=>set('appointmentZone',v)}/>
   </>}
  </>}
 </View>;
}

function DayBase({form,set}){
 const [manual,setManual]=useState(Boolean(form.dayPoint));
 const choices=pointChoices(form);
 const known=Boolean(form.basePlace.trim());
 const automatic=form.wholeJourney&&!manual;
 return <Card style={s.gap}>
  {form.wholeJourney&&<>
   <Field label="مدينة المغادرة" value={form.origin??''} onChange={v=>set('origin',v)} placeholder="مثال: الرياض"/>
   <Txt style={s.caption}>يختار النموذج نقطة بداية كل يوم ويقترح الطيران والمبيت ضمن الجدول. لا يتم أي حجز.</Txt>
  </>}
  <Field label="المبيت (اختياري)"  value={form.basePlace} onChange={v=>set('basePlace',v)}
   placeholder="اسم الفندق أو السكن إن كان معروفًا"/>
  {known&&<Txt style={s.caption}>يُستخدم مكان الإقامة لتحديد نقطة البداية، ويُرسل لإعداد البرنامج وحساب الانتقالات.</Txt>}
  {!known&&automatic&&
   <Button variant="quiet" title="تحديد نقطة بداية بنفسي" onPress={()=>setManual(true)}/> }
  {!known&&!automatic&&<>
   <Txt style={s.caption}>{!form.wholeJourney&&'الخادم المتصل لا يدعم اختيار النموذج لنقطة البداية بعد. '}يمكنك التخطيط قبل حجز السكن. اختر مكانًا تبدأ منه كل يوم وتعود إليه لحساب التنقلات.</Txt>
   {choices.map(place=><Button key={place} variant="outline" title={'استخدم '+place} onPress={()=>set('dayPoint',place)}/>)}
   <Field label="نقطة بداية اليوم والعودة" value={form.dayPoint??''} onChange={v=>set('dayPoint',v)}
    placeholder="اسم معلم أو محطة" hint="هذه نقطة لحساب المسار فقط. يمكنك تحديد المبيت لاحقًا."/>
   {form.wholeJourney&&<Button variant="quiet" title="اترك الاختيار للنموذج" onPress={()=>{set('dayPoint','');setManual(false)}}/>}
  </>}
 </Card>;
}

function TravelDetails({form,item,set}){
 const times=item?travelFields(item):[];
 return <>
  {form.children>0&&Array.from({length:form.children},(_,i)=><Stepper key={i} label={'عمر الطفل '+(i+1)}
   min={0} max={17} value={form.childAges?.[i]??null} onChange={age=>{
    const ages=[...(form.childAges??[])];ages[i]=age;set('childAges',ages);
   }}/>)}
  {times.length>0&&<Card style={s.gap}>
   <Txt weight="semibold">أوقات السفر بالتوقيت المحلي</Txt>
   <Txt style={s.caption}>هذه مواعيد تجريبية. لا يلزم إدخال رقم رحلة أو حجز.</Txt>
   {times.map(({key,label})=><TimePicker key={key} label={label} value={form[key]??''} onChange={v=>set(key,v)}/>)}
  </Card>}
  {item?.scenario.totalBudget&&<Field label="ميزانية الرحلة كاملة بالريال" value={form.budget??''}
   onChange={v=>set('budget',v)}/>}
 </>;
}
function GeneralBasics({form,onChange}){
 const set=(key,value)=>{
  const next=changeBase(form,key,value);
  if(['adults','children','childAges'].includes(key))next.partySelected=true;
  onChange(next);
 };
 const when={start:form.startDate,end:form.lastDate};
 const flexible=needsPeriod(form);
 return <View style={s.gap}>
  <Field label="إلى أين؟" value={form.destination} onChange={v=>set('destination',v)} placeholder="مدينة أو أكثر، أو اتركها مفتوحة"/>
  <Field multiline label="رغباتك وقيود الرحلة" value={form.preferences??''} onChange={v=>set('preferences',v)}
   placeholder="مثلاً، أريد رحلة عائلية هادئة بجانب البحر"/>
  <Txt style={s.caption}>تكفي الوجهة أو وصف الرحلة. يمكنك ترك الفترة والمدة للاقتراح.</Txt>
  {form.openDates?<Card style={s.gap}>
   <TravelDates when={when} min={pm.localToday()} put={change=>onChange(range(form,change))}/>
  </Card>:<Button variant="outline" title="تحديد التواريخ (اختياري)" onPress={()=>set('openDates',true)}/>}
  {flexible&&form.fixed?.map(a=><Txt key={a.date+a.start}>موعد ثابت · {a.title} · {f.fullDate(a.date)} · {a.start}</Txt>)}
  {flexible&&form.customize&&<>
   {form.durationDays?<><Stepper label="مدة الرحلة بالأيام" value={form.durationDays} min={1} max={nt.MAX_DAYS} onChange={v=>set('durationDays',v)}/>
    <Button variant="quiet" title="اترك المدة للاقتراح" onPress={()=>set('durationDays',null)}/></>:
    <Button variant="outline" title="تحديد المدة بالأيام" onPress={()=>set('durationDays',1)}/>}
   <Button variant="quiet" title={form.partySelected?'اترك عدد المسافرين مفتوحًا':'تحديد عدد المسافرين'} onPress={()=>set('partySelected',!form.partySelected)}/>
  </>}
  {(!flexible||form.partySelected)&&<>
   <Stepper label="البالغون" value={form.adults} min={1} max={nt.MAX_PARTY} onChange={v=>set('adults',v)}/>
   <Stepper label="الأطفال" value={form.children} min={0} max={nt.MAX_PARTY} onChange={v=>set('children',v)}/>
   <TravelDetails form={form} set={set}/>
  </>}
  {(!flexible||form.customize)&&<>
   {flexible?<><Field label="مدينة المغادرة" value={form.origin??''} onChange={v=>set('origin',v)}/>
    <Field label="المبيت (اختياري)" value={form.basePlace} onChange={v=>set('basePlace',v)}/>
    <Field label="الميزانية المستهدفة للرحلة كاملة" value={form.budget??''} onChange={v=>set('budget',v)}/>
    <Field label="رمز العملة" value={form.currency??''} onChange={v=>set('currency',v)}/></>:<>
    <DayBase form={form} set={set}/>
    <PreviewFields Field={Field} form={form} set={set}/>
    <MoreDetails form={form} onChange={onChange}/>
   </>}
  </>}
  {flexible&&!form.customize&&<Button variant="quiet" title="تخصيص الرحلة" onPress={()=>set('customize',true)}/>}
 </View>;
}
function Basics({form,onChange,item}){
 if(form.choices)return <RequestChoices form={form} onChange={onChange} Field={Field} Fixed={FixedAppointments} More={MoreDetails}/>;
 if(form.previewOnly&&Object.hasOwn(form,'lastDate'))return <GeneralBasics form={form} onChange={onChange}/>;
 const set=(k,v)=>onChange(changeBase(form,k,v));
 const auto=nt.zoneFor(form.destination);
 return <View style={s.gap}>
  <Field label="إلى أين؟" value={form.destination} onChange={v=>set('destination',v)} placeholder="مثال: إسطنبول"/>
  {form.previewOnly&&<Field multiline label="رغباتك وقيود الرحلة" value={form.preferences??''} onChange={v=>set('preferences',v)}
   placeholder="مثلاً، أفضّل المشي القصير وأرغب في رحلة يومية والعودة للمبيت"/>}
  {!form.wholeJourney&&!auto&&form.destination.trim()!==''&&<><Txt style={s.caption}>في أي بلد؟ نحتاجه لتوقيت الوجهة.</Txt>
   <Radio label="البلد" options={nt.ZONES} value={form.zone} onChange={v=>set('zone',v)}/></>}
  <DatePicker label="تاريخ البداية" value={form.startDate} onChange={v=>set('startDate',v)} min={pm.localToday()}/>
  <Txt style={s.caption}>{`تنتهي في ${f.fullDate(nt.endDate(form))??'—'}`}</Txt>
  <Txt weight="semibold">كم يومًا؟</Txt>
  <Radio label="عدد الأيام" options={Array.from({length:nt.MAX_DAYS},(_,i)=>({value:i+1,label:String(i+1)}))} value={form.days} onChange={v=>set('days',v)}/>
  <Txt weight="semibold">من المسافرون؟</Txt>
  <Stepper label="البالغون" value={form.adults??1} min={1} max={nt.MAX_PARTY} onChange={v=>set('adults',v)}/>
  <Stepper label="الأطفال" value={form.children??0} min={0} max={nt.MAX_PARTY} onChange={v=>set('children',v)}/>
  {(item||form.previewOnly)&&<TravelDetails form={form} set={set} item={item}/> }
  <DayBase form={form} set={set}/>
  {form.previewOnly&&<PreviewFields Field={Field} form={form} set={set}/>}
  <MoreDetails form={form} onChange={onChange}/>
 </View>;
}

// «ساعات اليوم» (#21): the window each day is planned in; fixed appointments must fall inside it.
function DayHours({form,onChange}){
 const h=nt.dayHours(form);
 const set=(k,v)=>onChange(nt.setDayHour(form,k,v));
 return <View style={s.gap}>
  <Txt weight="semibold">ساعات اليوم</Txt>
  <Txt style={s.caption}>نرتّب برنامج كل يوم بين هاتين الساعتين.</Txt>
  <Stepper label="يبدأ" value={h.start} min={h.startMin} max={h.startMax} step={h.step} format={f.clock} onChange={v=>set('start',v)}/>
  <Stepper label="ينتهي" value={h.end} min={h.endMin} max={h.endMax} step={h.step} format={f.clock} onChange={v=>set('end',v)}/>
 </View>;
}

function Draft({view,onEdit}){
 return <View style={s.gap}>
  <Txt style={s.muted}>{view.summary}</Txt>
  <Banner tone="info" text={view.note}/>
  {view.expired&&<Banner tone="danger" text="انتهت صلاحية المسودة؛ ابدأ طلبًا جديدًا."/>}
  {view.nothing&&<Banner tone="warn" text={view.nothing}/>}
  {view.issues.map(t=><Banner key={t} tone="danger" text={t}/>)}
  {view.days.map(d=><Card key={d.dayId} style={s.gap}>
   <Txt weight="bold" accessibilityRole="header" aria-level={2}>{d.title}</Txt>
   {d.empty&&<Txt style={s.muted}>لا أنشطة مقترحة لهذا اليوم.</Txt>}
   {d.items.map(i=><View key={i.id} style={s.gap}>
    <View style={s.item}>
     <Txt style={s.time}>{i.time}</Txt>
     <View style={{flex:1}}><Txt weight="semibold">{i.title}{i.fixed?' · ثابت':''}</Txt>{i.place&&<Txt style={s.caption}>{i.place}</Txt>}{i.length&&<Txt style={s.caption}>{i.length}</Txt>}<Txt style={s.caption}>{i.source}</Txt></View>
    </View>
    {onEdit&&i.editable&&<View style={s.row}>
     <Button variant="quiet" title="بدّله" accessibilityHint={`بدائل لـ${i.title}`} onPress={()=>onEdit({kind:'replace',activityId:i.activityId,title:i.title})}/>
     <Button variant="quiet" title="احذفه" accessibilityHint={`يحذف ${i.title} من المسودة`} onPress={()=>onEdit({kind:'remove',activityId:i.activityId,title:i.title})}/>
    </View>}
   </View>)}
   {onEdit&&<Button variant="outline" title="أضف نشاطًا مقترحًا لهذا اليوم" onPress={()=>onEdit({kind:'complete',dayId:d.dayId,title:d.title})}/>}
  </Card>)}
  {view.withheld.length>0&&<><SectionHeader title="لم نُدرجها"/>{view.withheld.map(t=><Txt key={t} style={s.caption}>• {t}</Txt>)}</>}
  {view.blockedNote&&<Banner text={view.blockedNote}/>}
 </View>;
}

// One draft edit at a time: options (replace/complete) → preview → accept, or remove → preview → accept.
function EditPanel({edit,busy,onPick,onAccept,onClose}){
 const ov=edit.options,pv=edit.preview;
 return <Card style={s.gap}>
  <Txt weight="bold" accessibilityRole="header" aria-level={2}>{pv?'راجع التعديل':ov?.title??edit.title}</Txt>
  {!ov&&!pv&&<ActivityIndicator color={c.primary} accessibilityLabel="جارٍ التحميل"/>}
  {ov&&!pv&&<>
   {ov.empty&&<Txt style={s.muted}>{ov.empty}</Txt>}
   {ov.options.map(o=><View key={o.id} style={s.option}>
    <Txt weight="semibold">{o.name}</Txt>
    {o.place&&<Txt style={s.caption}>{o.place}</Txt>}
    <Txt style={s.muted}>{o.time}{o.shift?` · ${o.shift}`:''}</Txt>
    <Txt style={s.caption}>{o.source}</Txt>
    {o.route?<Txt style={[s.caption,o.route.tone==='warn'&&s.warn,o.route.tone==='ok'&&s.ok]}>{o.route.text}</Txt>:null}
    <Button variant="outline" title="اختره" disabled={busy||!!o.route?.blocked} onPress={()=>onPick(o.id)}/>
   </View>)}
   {ov.limited?<Txt style={s.caption}>{ov.limited}</Txt>:null}
   {ov.note&&<Txt style={s.caption}>{ov.note}</Txt>}
  </>}
  {pv&&<>
   <Txt>{pv.text}</Txt>
   {pv.affected&&<Txt style={s.muted}>{pv.affected}</Txt>}
   {pv.issues.map(t=><Banner key={t} tone={pv.blocked?'danger':'info'} text={t}/>)}
   {pv.note&&<Txt style={s.caption}>{pv.note}</Txt>}
   {!pv.blocked&&<Button title={busy?'جارٍ التطبيق…':'طبّق على المسودة'} disabled={busy} onPress={onAccept}/>}
  </>}
  <Button variant="quiet" title="تراجع" disabled={busy} onPress={onClose}/>
 </Card>;
}

const {PENDING:PILOT_PENDING,PILOT_CASE,PILOT_INPUT_ERROR}=require('../whole-source.cjs');
const initialStep=resume=>resume?'generating':'basics';
const pilotExitLabel=(api,fallback)=>api.operatorPilot?'العودة إلى رحلاتي':fallback;
function saveAccess(reference,api){
 if(reference.journey&&reference.draftOnly)return 'ستجد المسودة في «رحلاتي». لا حجز أو دفع.';
 if(reference.journey&&api.operatorPilot)return 'بعد الحفظ للتخطيط يمكنك فتح البرنامج نفسه من «رحلاتي». لا يتم حجز أو دفع.';
 if(reference.journey)return 'بعد الحفظ يمكنك فتح البرنامج من «رحلاتي» ومعاينة وقت آخر للزيارات المرنة دون تغيير الرحلة.';
 return reference.draftOnly&&api.partialRemoval?'بعد الحفظ يمكنك معاينة حذف زيارة مرنة من «رحلاتي». تبقى المواعيد الثابتة محفوظة.':rv.SAVE.access;
}
const referenceSaveLabel=(reference,busy)=>{
 if(busy){return rv.SAVE.saving}
 return reference?.draftOnly?'احفظ كمسودة في «رحلاتي»':rv.SAVE.cta;
};

// Keep the legacy and model-authored views separate before rendering either one.
function tripDisplay(draft,step,api,route){
 const reference=draft&&rv.fromDraft(draft);
 const partial=step==='plan'&&reference?.draftOnly&&!reference.journey&&api.readPartial;
 const planned=!partial&&reference&&rv.planView(reference.plan,reference.journey);
 const routeView=route&&em.routeView(route.template,route.selection,route.chosen,draft?.model);
 // The legacy draft view needs the legacy model; the model's plan has its own view (#557).
 const dv=draft&&!reference&&nt.draftView(draft);
 return {reference,partial,planned,routeView,dv};
}

function FlowHeading({back,step,dv,reference,destination,recoveringPilot,operatorPilot,readOnly}){
 return <View style={s.head}>
   {back&&<Pressable accessibilityRole="button" accessibilityLabel="رجوع" onPress={back} style={s.back}><Txt style={{color:c.primary}}>→ رجوع</Txt></Pressable>}
   <Txt weight="bold" style={{fontSize:size.xl}} accessibilityRole="header" aria-level={1}>{(recoveringPilot?'استرجاع المعايرة':null)??(dv?dv.title:(reference&&destination.trim())||'رحلة جديدة')}</Txt>
   <Txt style={s.muted}>{{basics:recoveringPilot?'تحقق من الطلب السابق دون إرسال طلب جديد.':'أخبرنا بالأساسيات، ونقترح برنامجًا لكل يوم تراجعه قبل الحفظ.',generating:operatorPilot?'نتابع حالة المعايرة.':'نبحث في المصادر ونبني البرنامج.',draft:'هذه مسودة. راجعها، ثم نجهّز الأماكن والانتقالات لتعتمدها.',plan:readOnly?'البرنامج المسجّل للقراءة فقط.':'راجع برنامجك والمعلومات التي تحتاج إلى تأكيد.',outcome:'لم يكتمل برنامج قابل للحفظ.',route:'غيّر مكان أي محطة أو وسيلة الانتقال.',review:'راجع الأماكن والانتقالات ثم احفظ.'}[step]}</Txt>
  </View>;
}

function localReview(api,status){
 if(!api.chargeNotice)return null;
 return require('../calibration-outcome.cjs').calibrationOutcome(status,api.travelerCase);
}

function SaveConsent({accepted,setAccepted,text}){
 return <Pressable accessibilityRole="checkbox" accessibilityState={{checked:accepted}} aria-checked={accepted} onPress={()=>setAccepted(v=>!v)} style={[s.consent,accepted&&s.chipOn]}>
    <Txt>{accepted?'☑':'☐'} {text}</Txt>
   </Pressable>;
}

function PlanActions({api,reference,checkingSave,busy,error,accepted,setAccepted,checkAgain,saveReference,onCancel,onExit}){
 if(api.calibrationReadOnly)return <>
    <Banner tone="info" text={api.chargeNotice}/>
    <Button title="العودة إلى رحلاتي" onPress={onCancel}/>
 </>;
 if(checkingSave)return <View style={s.gap}>
    {error!==''&&<Banner tone="warn" text={error}/>}
    <Button title={busy?'جارٍ التحقق…':'تحقق من الحفظ'} disabled={busy} onPress={checkAgain}/>
    <Button variant="quiet" title="العودة إلى رحلاتي" disabled={busy} onPress={onCancel}/>
 </View>;
 const previewOnly=!!api.generalPreview;
 return <>
   {reference.canSave&&<Txt style={s.muted}>{saveAccess(reference,api)}</Txt>}
   {previewOnly&&!reference.canSave?
    <Banner tone="warn" text="يمكنك عرض البرنامج. بعض تفاصيله تحتاج إلى مراجعة قبل الحفظ."/>:
    <>{!reference.canSave&&<Banner tone="warn" text={rv.SAVE.blocked}/>}</>}
   {(!previewOnly||reference.canSave)&&<>
   <SaveConsent accepted={accepted} setAccepted={setAccepted} text={rv.SAVE.consent}/>
   {error!==''&&<Banner tone="danger" text={error}/>}
   <Button title={referenceSaveLabel(reference,busy)} disabled={busy||!accepted||!reference.canSave} onPress={saveReference}/></>}
   <Button variant="quiet" title={previewOnly?'رحلاتي':pilotExitLabel(api,'ابدأ من جديد')} disabled={busy} onPress={onExit}/>
 </>;
}

function IncompleteProgram({api,outcome,attempt,busy,checkPrevious,onExit}){
 return <>
   <Card style={s.gap}>
    <Txt weight="bold" accessibilityRole="header" aria-level={2}>{outcome.title}</Txt>
    {outcome.question&&<Txt>{outcome.question}</Txt>}
    {outcome.reviewText&&<Txt>{outcome.reviewText}</Txt>}
    {outcome.missing&&<Txt style={s.muted}>أيام لم تُعدّ: {outcome.missing.join('، ')}</Txt>}
    <Txt style={s.caption}>{api.operatorPilot?'لم يُحفظ هذا البرنامج. يمكنك قراءة نتيجة المعايرة نفسها دون إرسال جديد.':outcome.hint}</Txt>
   </Card>
   {outcome.view&&<ReferencePlan view={outcome.view}/>}
   {api.operatorPilot&&attempt&&<Button variant="outline" title="استرجع الطلب السابق دون بحث جديد" disabled={busy} onPress={checkPrevious}/>}
   <Button title={api.generalPreview?'العودة إلى رحلاتي':pilotExitLabel(api,'عدّل الطلب')} onPress={onExit}/>
 </>;
}

function GenerationProgress({wait,onCancel}){
 return <>
  <Card style={[s.gap,{alignItems:'center'}]}>
   <ActivityIndicator color={c.primary} accessibilityLabel="جارٍ التوليد"/>
   {wait?<><Txt weight="semibold" accessibilityLiveRegion="polite">{wait.stage}</Txt><Txt style={s.muted}>{wait.text}</Txt></>
    :<Txt style={s.muted}>قد يستغرق دقيقة أو أكثر. لا تغلق الشاشة.</Txt>}
  </Card>
  {wait&&<Button variant="outline" title="عد إلى رحلاتي" accessibilityHint="الطلب يكتمل دونك؛ تجده في «رحلاتي»" onPress={onCancel}/>}
 </>;
}

function DraftReview({dv,busy,startEdit,startRoute,onReset}){
 return <>
  <Draft view={dv} onEdit={dv.expired?null:startEdit}/>
   {dv.canReview&&<Button title={busy?ap.TEXT.preparing:'جهّز الأماكن والانتقالات'} disabled={busy} onPress={startRoute}/>}
  <Button variant="quiet" title="ابدأ من جديد" disabled={busy} onPress={onReset}/>
 </>;
}

function PendingActions({busy,recover,changed,sendChanged,notice}){
 return <Card style={s.gap}>
  <Txt>لم نتأكد من نتيجة الطلب السابق. يمكنك استرجاعه ببياناته الأصلية.</Txt>
  <Button title="استرجع الطلب السابق دون بحث جديد" disabled={busy} onPress={recover}/>
  {changed&&<>
   <Txt style={s.caption}>إرسال التعديلات يبدأ طلبًا جديدًا ولا يلغي الطلب السابق.</Txt>
   {notice&&<Banner tone="info" text={notice}/>}
   <Button variant="outline" title="أرسل طلبًا جديدًا بالتعديلات" disabled={busy} onPress={sendChanged}/>
  </>}
 </Card>;
}

export default function NewTripFlow({api,onSaved,onCancel,initial=null,resume=null,onAttempt}){
 const [fields,setFields]=useState(()=>initial??(resume?{...nt.initialForm(),destination:resume.destination}:nt.initialForm()));
 const [step,setStep]=useState(initialStep(resume));// basics → generating → draft → route → review
 const [attempt,setAttempt]=useState(resume?.requestId??null),[attemptKey,setAttemptKey]=useState(null),[draft,setDraft]=useState(null),[wait,setWait]=useState(null);
 const [route,setRoute]=useState(null),[open,setOpen]=useState(null),[review,setReview]=useState(null),[accepted,setAccepted]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [edit,setEdit]=useState(null);// {kind,activityId|dayId,title,options,preview,editId}
 const [note,setNote]=useState(null),[modeNotes,setModeNotes]=useState([]);
 // Places Rihla found or the traveler changed, kept across draft edits so a deletion asks nothing again.
 const known=useRef(ap.emptyKnown());
 const previewOnly=!!api.generalPreview;
 const [locked,setLocked]=useState(Boolean(api.generalPreview?.locked));
 const form={...fields,choices:api.generalPreview?.initial?.answerEntry===true&&Object.hasOwn(fields,'lastDate'),previewOnly,travelerCase:api.travelerCase,wholeJourney:previewOnly||typeof api.acceptWholeJob==='function'};
 const locality=String(draft?.trip?.destination??form.destination??'').trim();
 const call=(promise,then,onFail,errorText=nt.generationError)=>{
  setBusy(true);setError('');
  return promise.then(then).catch(e=>{
   if(e.body?.status==='route_review_blocked'){setReview({...em.reviewView(e.body,route?.template,draft?.model),raw:e.body.repair??null});setStep('review');return}
   setError(errorText(e));onFail?.(e);
  }).finally(()=>setBusy(false));
 };

 const formError=previewOnly?null:nt.check(form);
 // A draft the model planned end to end (#485) is reviewed and saved as it is: no place
 // picking or route review here, those are the model's (owner, 11 Dec).
 const stepFor=d=>rv.fromDraft(d)?'plan':'draft';
 const showDraft=(d,id)=>{
  if(previewOnly&&d!=null&&d.requestId===id&&['projected','original_only'].includes(d.status)&&api.openAnswer){
   api.openAnswer();return;
  }
  if(previewOnly&&d?.status==='needs_input'&&d.requestId===id&&typeof d.question==='string'){
   setOutcome({title:'نحتاج معلومة منك',question:d.question,reviewText:d.reason,hint:'لم يُنشأ برنامج أو يُنفّذ حجز.'});
   setStep('outcome');
   return;
  }
  if(d?.journey&&(d.requestId!==id||!rv.fromDraft(d)))throw new Error('تعذّر التحقق من برنامج الرحلة.');
  setWait(null);setDraft(d);setStep(stepFor(d))};
 // #320: the server keeps the accepted request; this screen only reads its state while open.
 const timer=useRef(null),alive=useRef(true);
 useEffect(()=>()=>{alive.current=false;clearTimeout(timer.current)},[]);
 const pending=useRef(resume),previousKey=useRef(null);
 const remember=(record,key)=>{
  pending.current=record;
  setAttempt(record?.requestId??null);setAttemptKey(key);
  return onAttempt?.(record?.requestId??null,record?.destination,null,record);
 };
 const forget=()=>remember(null,null);
 const restorePrevious=()=>{
  const original=nt.previousPending(pending.current);
  if(!original)return false;
  remember(original,previousKey.current);
  setWait(null);setStep('basics');
  setError('تعذّر إكمال الطلب المعدّل. يمكنك استرجاع الطلب السابق.');
  return true;
 };
 const missingJob=()=>{if(!restorePrevious())stopJob(gj.NOT_FOUND)};
 const stopJob=(text,status)=>{setWait(null);if(!api.operatorPilot){forget()}setError(api.operatorPilot?pilotStatusText(status):text);setStep('basics')};
 const [outcome,setOutcome]=useState(null);
 const follow=(status,id,n)=>{
  if(!alive.current)return;
  if(form.wholeJourney&&status?.requestId!==id){
   setWait(null);setError(api.operatorPilot?PILOT_PENDING:nt.UNVERIFIED);setStep('basics');return;
  }
  if(pending.current?.requestId===id&&pending.current.previous&&status?.requestId===id){
   const {requestId,destination,savedAt}=pending.current;
   pending.current=nt.pendingRecord(requestId,destination,savedAt);
   onAttempt?.(id,destination,null,pending.current);
  }
  // A question, a partial plan or a plan that needs correcting (#557): shown, not saved.
  const review=localReview(api,status);
  if(review){setWait(null);setOutcome(review);setStep('outcome');return}
  const ro=rv.blockedOutcome(status);
  if(ro){setWait(null);setOutcome(ro);setStep('outcome');return}
  const o=gj.jobOutcome(status,form.wholeJourney);
  // Keep both the pending ID and the attempt key. The same input must read this job back.
  if(o.kind==='verify'){setWait(null);setError(api.operatorPilot?PILOT_PENDING:o.text);setStep('basics');return}
  if(o.kind==='wait'){setWait(pilotWaitView(o,status.status,api.operatorPilot));setStep('generating');timer.current=setTimeout(()=>poll(id,n+1),gj.pollDelay(n));return}
  if(o.kind==='draft'){
   call(api.read(id),d=>showDraft(d,id),()=>setStep('basics'),api.operatorPilot?()=>PILOT_PENDING:nt.generationError);
   return;
  }
  if(o.kind==='saved'){onAttempt?.(null);onSaved(o.tripId,form.destination.trim());return}
  stopJob(o.text,status?.status);
 };
 const poll=(id,n)=>api.jobStatus(id).then(st=>follow(st,id,n)).catch(e=>{
  if(!alive.current)return;
  if(e?.status===404)return missingJob();
  timer.current=setTimeout(()=>poll(id,n+1),gj.pollDelay(n));// a dropped read is read again, never re-sent
 });
 // A server without the jobs route keeps the earlier single request (development server).
 const submit=body=>form.wholeJourney?api.acceptWholeJob(body).then(status=>({status})):api.acceptJob(body).then(status=>({status}),e=>{
  if(!gj.routeMissing(e))throw e;
  return api.generate(body).then(d=>({draft:d}));
 });
 // #607: one attempt per set of inputs. A second press with the same inputs reads the same request
 // back; only a refused request (4xx) or changed inputs start a new one. Nothing is resent on its own.
 const sending=useRef(false);
 const refused=e=>e!=null&&e.status>=400&&e.status<500&&e.status!==408&&e.status!==429;
 const readDraft=id=>api.read(id).then(d=>showDraft(d,id));
 const readBack=id=>{
  setStep('generating');setBusy(true);setError('');
  return api.jobStatus(id).then(st=>follow(st,id,0)).catch(e=>{
   if(gj.routeMissing(e))return readDraft(id);
   if(e?.status===404)return missingJob();
   throw e;
  }).catch(()=>{setError(api.operatorPilot?PILOT_PENDING:nt.UNVERIFIED);setStep('basics')}).finally(()=>{setBusy(false);sending.current=false});
 };
 const send=()=>{
  known.current=ap.emptyKnown();setStep('generating');setWait(null);
  const key=nt.attemptKey(form);
  let id=null,submitted=false;
  const start=async({requestId})=>{
   const body=nt.buildRequest(form,requestId);
   const record=nt.pendingRecord(requestId,form.destination);
   if(attempt&&pending.current?.requestId===attempt){
    previousKey.current=attemptKey;
    record.previous=nt.previousPending({...record,previous:pending.current});
   }
   id=requestId;
   await remember(record,key);
   submitted=true;
   return submit(body);
  };
  call(api.requestId().then(start),
   r=>r.draft?showDraft(r.draft,id):follow(r.status,id,0),
   e=>{
    if(attempt&&!id){setError('تعذّر بدء الطلب المعدّل. يمكنك استرجاع الطلب السابق.')}
    else if(e.code===PILOT_INPUT_ERROR){forget();setError(api.calibrationLabel??PILOT_CASE)}
    else if(api.operatorPilot){setError(id===null?nt.generationError(e):PILOT_PENDING)}
    else if((!submitted||refused(e))&&!restorePrevious()){forget()}
    setStep('basics');
   }).finally(()=>{sending.current=false});
 };
 const generate=()=>{
  if(sending.current)return;
  // The button can be enabled by a render from before the destination's day changed: re-check
  // here, so attemptKey never throws and the button never stays locked.
  const problem=nt.check(form);
  if(problem){setError(problem);return}
  sending.current=true;
  // A request reopened after a reload has no key here: it is read back too, never replaced unasked.
  if(attempt)return readBack(attempt);
  send();
 };
 const startOver=()=>{
  if(sending.current||api.operatorPilot||!attempt||!nt.changedAttempt(form,attemptKey))return;
  // Keep the previous recovery handle until the new request gets its own ID.
  sending.current=true;send();
 };
 // Reopened after the app closed (#320): read the same request back once; a miss is explained, not retried.
 const begin=useRef(null);
 const legacyResume=id=>api.read(id).then(d=>showDraft(d,id)).catch(e=>{setError(api.operatorPilot?PILOT_PENDING:nt.resumeError(e));setStep('basics')});
 begin.current=()=>{
  if(!resume)return;
  const id=resume.requestId;
  setBusy(true);
  api.jobStatus(id).then(st=>follow(st,id,0)).catch(e=>{
   if(gj.routeMissing(e))return legacyResume(id);
   if(e?.status===404)return missingJob();
   setError(api.operatorPilot?PILOT_PENDING:nt.resumeError(e));setStep('basics');
  }).finally(()=>setBusy(false));
 };
 useEffect(()=>begin.current(),[]);
 // Rihla prepares the places and reviews the transitions; the traveler only looks and saves.
 // A label with no search result is the only thing left to choose by hand.
 const showReview=(r,t)=>{setReview(em.reviewView(r,t,draft.model));setAccepted(false);setStep('review')};
 // A leg that does not fit is switched to the mode the server found fitting, then reviewed again.
 const reviewed=(sel,t)=>am.reviewFitting(x=>api.review(attempt,x),sel).then(({result,selection,changes,exhausted})=>{
  setRoute(r=>r&&{...r,selection});setModeNotes([...changes.map(c=>am.changeText(c,t)),...(exhausted?[am.EXHAUSTED(changes.length)]:[])]);
  if(result.status==='route_review_blocked'){setReview({...em.reviewView(result,t,draft.model),raw:result.repair??null});setStep('review');return}
  showReview(result,t);
 });
 const startRoute=()=>{
  setNote(null);setModeNotes([]);
  let prepared=null;
  call(api.template(attempt).then(t=>ap.prepare({template:t,selection:em.routeSelection(t),chosen:{}},locality,api.search,known.current,`${attempt}|${locality}`)).then(p=>{
   prepared=p;known.current=p.known;setRoute(p.route);
   if(p.missing.length){setNote(ap.noteFor(p));setStep('route');return null}
   return reviewed(p.route.selection,p.route.template);
  }).catch(e=>{
   if(prepared&&e.body?.status==='route_review_blocked'){setReview({...em.reviewView(e.body,prepared.route.template,draft.model),raw:e.body.repair??null});setStep('review');return}
   throw e;
  }));
 };
 const pick=(st,p,name,address=null)=>{
  setRoute(r=>{
   const next={...r,selection:em.changedStop(r.selection,st.day,st.index,p.placeId,p.confirmed),chosen:{...r.chosen,[st.key]:{label:st.label,placeId:p.placeId,name,address}}};
   known.current=ap.remember(known.current,next);
   return next;
  });
  setOpen(null);
 };
 const mode=(l,m)=>setRoute(r=>({...r,selection:em.changedMode(r.selection,l.day,l.index,m)}));
 const rev=()=>draft.trip.revision;
 // Draft edits explain edit failures, not generation ones (#312).
 const editCall=(promise,then,onFail)=>call(promise,then,onFail,e=>nt.editError(e,draft));
 const startEdit=e=>{
  setEdit(e);
  editCall(api.editPreview(attempt,nt.editRequest(e,rev())),r=>setEdit(x=>x&&(e.kind==='remove'
   ?{...x,preview:nt.editPreviewView(r,draft.model),editId:r.editId}
   :{...x,options:nt.optionsView(r)})),()=>setEdit(null));
 };
 const pickOption=id=>editCall(api.editPreview(attempt,nt.editRequest(edit,rev(),id)),r=>setEdit(x=>x&&{...x,preview:nt.editPreviewView(r,draft.model),editId:r.editId}));
 // An accepted edit changes the draft: any earlier route review no longer applies.
 const acceptEdit=()=>editCall(api.editAccept(attempt,{editId:edit.editId,baseRevision:rev()}),d=>{setDraft(d);setEdit(null);setRoute(null);setReview(null)});
 const runReview=()=>{setModeNotes([]);call(reviewed(route.selection,route.template))};
 // Accepting the server's walking repair edits the draft, then the route is reviewed again with the
 // places already confirmed (generation-form.repairSelection keeps them only at the next revision).
 const acceptRepair=()=>call(api.editAccept(attempt,gf.repairAcceptance(draft,review.raw)).then(d=>{setDraft(d);return api.template(attempt)}),t=>{
  const selection=gf.repairSelection(t,route.selection);
  setRoute({template:t,selection,chosen:em.carryChosen(selection,route.chosen)});setReview(null);setStep('route');
 });
 const approve=()=>call(api.approve(attempt,review.reviewId),r=>{onAttempt?.(null);onSaved(r.trip.id,r.trip.destination??form.destination.trim())});
 const {reference,partial,planned,routeView,dv}=tripDisplay(draft,step,api,route);
 const [checkingSave,setCheckingSave]=useState(false);
 const saving=useRef(false);
 const verifySave=async failure=>{
  const recover=reference.journey?recoverWholeSave:recoverDaySave;
  const saved=await (previewOnly?api.generalPreview.recoverSave(draft):recover(api,attempt,draft,failure)).catch(()=>null);
  if(!alive.current)return;
  if(!saved){
   setError('لم نتمكن من تأكيد الحفظ. يمكنك التحقق من حالة الطلب دون إعادة الحفظ أو البحث.');
   return;
  }
  onAttempt?.(null);
  onSaved(saved.id,form.destination.trim(),reference.draftOnly,saved.revision,reference.journey);
 };
 const checkAgain=async()=>{
  if(saving.current)return;
  saving.current=true;
  setBusy(true);setError('');
  try{await verifySave({unverifiedReceipt:true})}
  finally{saving.current=false;setBusy(false)}
 };
 const saveReference=async()=>{
  if(saving.current||checkingSave||!reference?.canSave)return;
  saving.current=true;
  setBusy(true);setError('');
  try{
   const r=await api.approveReference(attempt,rv.saveBody(reference.revision,reference.draftOnly));
   if(previewOnly){
    await verifySave();
    if(alive.current)setCheckingSave(true);
    return;
   }
   const id=rv.savedTripId(r);
   const revision=reference.journey?savedRevision(r,draft):undefined;
   if(!id||revision===null)throw Object.assign(new Error('تعذر التحقق من إيصال حفظ الرحلة.'),{unverifiedReceipt:true});
   onAttempt?.(null);
   onSaved(id,r?.trip?.destination??form.destination.trim(),reference.draftOnly,revision,reference.journey);
  }catch(e){
   if(!alive.current)return;
   if((reference.journey||draft?.referencePlan)&&uncertainWholeSave(e)){
    setCheckingSave(true);
    await verifySave(e);
    return;
   }
   const out=rv.saveError(e);
   setError(out.text);setAccepted(false);
   if(out.reread){await api.read(attempt).then(d=>showDraft(d,attempt)).catch(()=>null)}
  }finally{saving.current=false;setBusy(false)}
 };
 const exitPlan=()=>{
  if(previewOnly||api.operatorPilot){onCancel();return}
  setDraft(null);setAttempt(null);setAccepted(false);onAttempt?.(null);setStep('basics');
 };
 const exitOutcome=()=>{
  if(previewOnly||api.operatorPilot){onCancel();return}
  setOutcome(null);setDraft(null);setAttempt(null);onAttempt?.(null);setStep('basics');
 };
 const placeList=ap.placesView(route);
 // A pending operator request is never a new editable trip. Resume records only carry
 // its ID and destination, not the original form, and checking it needs no form validation.
 const recoveringPilot=step==='basics'&&api.operatorPilot&&!!attempt;
 const checkPrevious=()=>{
  if(sending.current||!attempt)return;
  sending.current=true;
  return readBack(attempt);
 };
 const back={basics:locked?null:onCancel,draft:null,plan:null,outcome:null,route:()=>setStep('draft'),review:()=>setStep('route')}[step]??null;

 const previewControl=previewOnly&&(<PreviewAction form={form} session={api.generalPreview} locked={locked} onLock={setLocked}
    onDraft={d=>{const id=api.generalPreview.requestId;setAttempt(id);showDraft(d,id)}}/>);
 return <View style={{flex:1}}>
 <ScrollView contentContainerStyle={[s.body,previewOnly&&s.general]} keyboardShouldPersistTaps="handled">
  {!(form.choices&&step==='basics')&&<FlowHeading readOnly={api.calibrationReadOnly} back={back} step={step} dv={dv} reference={reference} destination={form.destination} recoveringPilot={recoveringPilot} operatorPilot={api.operatorPilot}/>}
  {step!=='plan'&&error!==''&&<Banner tone="danger" text={error}/>}

  {step==='basics'&&!recoveringPilot&&form.fromBooking&&<Card style={s.gap}>
   <Txt weight="semibold">من حجزك</Txt>
   <Txt style={s.muted}>عبّأنا الوجهة والتواريخ من الحجز؛ راجعها وأكمل الباقي.</Txt>
   {form.timeReview&&<Banner tone="warn" text={form.timeReview}/>}
   {form.clipped&&<Txt style={s.caption}>{form.clipped}</Txt>}
   {form.overnight&&<Txt style={s.caption}>{form.overnight}</Txt>}
   {(form.fixed??[]).length>0&&<Txt style={s.caption}>ومواعيده الثابتة تحت «مواعيد ثابتة».</Txt>}
  </Card>}
  {recoveringPilot&&<Card style={s.gap}>
   <Txt weight="semibold">{form.destination.trim()||'الطلب السابق'}</Txt>
   <Button title="استرجع الطلب السابق دون بحث جديد" disabled={busy} onPress={checkPrevious}/>
   <Button variant="quiet" title="العودة إلى رحلاتي" disabled={busy} onPress={onCancel}/>
  </Card>}
  {step==='basics'&&!recoveringPilot&&<>{api.operatorPilot&&<Banner tone="info" text={api.calibrationLabel??PILOT_CASE}/>}{!locked&&<Basics form={form} item={api.travelerCase} onChange={setFields}/>}
   {formError&&form.destination.trim()!==''&&<Txt style={s.caption}>{formError}</Txt>}
   {previewOnly&&!form.choices&&previewControl}
   {!previewOnly&&<>
   {attempt?<PendingActions busy={busy} recover={checkPrevious} sendChanged={startOver}
    changed={!api.operatorPilot&&nt.changedAttempt(form,attemptKey)} notice={api.chargeNotice}/>:<>
   {api.chargeNotice&&<Banner tone="info" text={api.chargeNotice}/>}
   <Button title="اقترح البرنامج" disabled={busy||!!formError} onPress={generate}/>
   <Txt style={s.caption}>{nt.SEND_NOTE}</Txt>
   </>}</>}</>}

  {step==='generating'&&<GenerationProgress wait={wait} onCancel={onCancel}/>}

  {step==='draft'&&dv&&edit&&<EditPanel edit={edit} busy={busy} onPick={pickOption} onAccept={acceptEdit} onClose={()=>setEdit(null)}/>}
  {step==='draft'&&dv&&!edit&&<DraftReview dv={dv} busy={busy} startEdit={startEdit} startRoute={startRoute}
   onReset={()=>{known.current=ap.emptyKnown();setDraft(null);setAttempt(null);setRoute(null);setReview(null);setStep('basics')}}/>}

  {partial&&<PartialDraft key={attempt+':'+reference.revision} read={api.readPartial}
   requestId={attempt} tripId={draft.trip.id} revision={reference.revision} onBack={onCancel}
   approve={api.approveReference} onSaved={id=>{onAttempt?.(null);onSaved(id,form.destination.trim(),true)}}/>}
  {step==='plan'&&planned&&<>
   <View testID="traveler-program"><GeneralDecision model={draft}/><VisitMediaContext.Provider value={draft.activityMedia}><ReferencePlan requestId={draft.requestId} view={planned} journey={reference.journey}/></VisitMediaContext.Provider></View>
   <PlanActions api={api} reference={reference} checkingSave={checkingSave} busy={busy} error={error}
    accepted={accepted} setAccepted={setAccepted} checkAgain={checkAgain} saveReference={saveReference}
    onCancel={onCancel} onExit={exitPlan}/>
  </>}

  {step==='outcome'&&outcome&&<IncompleteProgram api={api} outcome={outcome} attempt={attempt}
   busy={busy} checkPrevious={checkPrevious} onExit={exitOutcome}/>}

  {step==='route'&&note&&<Banner tone="info" text={note}/>}
  {step==='route'&&routeView&&<><RouteStep view={routeView} locality={locality} search={api.search} open={open} onOpen={setOpen} onPick={pick} onMode={mode}
    groups={em.reuseGroups(routeView)} onApplyGroup={g=>setRoute(r=>em.applyReuse(r,g))}/>
   {!routeView.ready&&<Txt style={s.muted}>باقي {routeView.missing} من المحطات بلا تأكيد.</Txt>}
   <Button title="راجع الانتقالات" disabled={busy||!routeView.ready} onPress={runReview}/></>}

  {step==='review'&&review&&<>
   {modeNotes.map(t=><Banner key={t} tone="info" text={t}/>)}
   {review.state==='blocked'&&<Card style={s.gap}>
    <Txt weight="bold" accessibilityRole="header" aria-level={2}>لا يمكن الاعتماد بعد</Txt>
    {review.issues.map(t=><Banner key={t} tone="danger" text={t}/>)}
    {review.suggestion&&<Txt>{review.suggestion}</Txt>}
    <Button variant="outline" title="عدّل الأماكن أو الوسائل" onPress={()=>setStep('route')}/>
   </Card>}
   {review.state==='blocked'&&review.repair&&<Card style={s.gap}>
    <Txt weight="bold" accessibilityRole="header" aria-level={2}>{review.repair.title}</Txt>
    <Txt style={s.muted}>{review.repair.need}</Txt>
    {review.repair.changes.map(t=><Txt key={t}>{t}</Txt>)}
    {review.repair.before.length>0&&<><Txt weight="semibold">الترتيب الحالي</Txt>{review.repair.before.map(t=><Txt key={t} style={s.muted}>{t}</Txt>)}
     <Txt weight="semibold">الترتيب المقترح</Txt>{review.repair.after.map(t=><Txt key={t}>{t}</Txt>)}</>}
    {review.repair.warning&&<Banner text={review.repair.warning}/>}
    <Button title={review.repair.cta} disabled={busy} onPress={acceptRepair}/>
    <Txt style={s.caption}>{review.repair.afterNote}</Txt>
   </Card>}
   {review.state!=='blocked'&&<>
    {placeList.length>0&&<Card style={s.gap}>
     <Txt weight="bold" accessibilityRole="header" aria-level={2}>الأماكن</Txt>
     <Txt style={s.caption}>{ap.TEXT.review}</Txt>
     {placeList.map(p=><View key={p.label+p.name} style={s.gap}>
      <Txt weight="semibold">{p.label}</Txt>
      <Txt>{p.name}</Txt>{p.address&&<Txt style={s.caption}>{p.address}</Txt>}
      {p.conflict&&<Txt style={{color:c.warnFg,fontSize:size.sm}}>{ap.TEXT.conflict}</Txt>}
     </View>)}
     <Button variant="outline" title="غيّر مكانًا" accessibilityHint="يفتح المحطات لتغيير مكان أي منها" onPress={()=>setStep('route')}/>
    </Card>}
    {review.days.map(d=><Card key={d.dayId} style={s.gap}>
     <Txt weight="semibold">{d.title}</Txt>
     {d.legs.map(l=><View key={l.key}><Txt>{l.text}</Txt><Txt style={s.caption}>{l.detail}</Txt></View>)}
    </Card>)}
   <SaveConsent accepted={accepted} setAccepted={setAccepted} text="أفهم أن الأنشطة مرشحات غير مؤكدة التوفر، ولا حجز."/>
    <Button title={busy?'جارٍ الحفظ…':'احفظ الرحلة'} disabled={busy||!accepted} onPress={approve}/>
   </>}</>}
 </ScrollView>
 {form.choices&&step==='basics'&&!recoveringPilot&&<View style={[s.general,{padding:10}]}>{previewControl}</View>}
 </View>;
}

const s=StyleSheet.create({
 general:{width:'100%',maxWidth:880,alignSelf:'center',backgroundColor:'#f5f6f1'},
 body:{padding:space.lg,gap:space.lg,paddingBottom:120},
 head:{gap:6},back:{alignSelf:'flex-end',paddingVertical:6,minHeight:44,justifyContent:'center'},
 gap:{gap:8},wrap:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},
 chip:{minHeight:44,paddingHorizontal:14,justifyContent:'center',borderRadius:22,borderWidth:1,borderColor:c.border,backgroundColor:c.surface},
 chipOn:{borderColor:c.primary,backgroundColor:c.primarySoft},
 fixedRow:{flexDirection:'row-reverse',alignItems:'center',gap:8},
 consent:{minHeight:44,padding:12,borderRadius:12,borderWidth:1,borderColor:c.border,backgroundColor:c.surface,justifyContent:'center'},
 more:{minHeight:44,padding:12,borderRadius:12,borderWidth:1,borderStyle:'dashed',borderColor:c.primary,gap:4,justifyContent:'center'},
 input:{minHeight:44,borderWidth:1,borderColor:c.border,borderRadius:10,paddingHorizontal:12,textAlign:'right',backgroundColor:c.surface,fontSize:size.md},
 item:{flexDirection:'row-reverse',gap:10,alignItems:'flex-start'},row:{flexDirection:'row-reverse',gap:8},
 option:{gap:4,paddingTop:10,borderTopWidth:1,borderTopColor:c.border},time:{color:c.muted,minWidth:48,textAlign:'left',fontSize:size.sm},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},warn:{color:c.warnFg},ok:{color:c.successFg},
});
