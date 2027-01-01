import React,{useState} from 'react';
import {Pressable,StyleSheet,View} from 'react-native';
import {Txt,Button} from './components';
import {TravelDates} from './TripChoices';
import {Stepper} from './screens/PreferenceEditor';
const {color:c}=require('./tokens.cjs');
const {daysCount,fullDate,monthYear}=require('./format.cjs');
const {nextRange}=require('./written-trip.cjs');
const {range,durationNotice}=require('./general-entry.cjs');
const {localToday}=require('./picker-model.cjs');
const {bookingChoices,bookingSummary,confirmDestination,confirmRoute,infer,manual,search,interests}=require('./request-choices.cjs');
function Grid({items,selected,pick,cols=items.length}){
 const rows=[];
 for(let i=0;i<items.length;i+=cols)rows.push(items.slice(i,i+cols));
 return rows.map(row=><View key={row.join('|')} style={s.row}>{row.map(label=>{
  const on=selected.includes(label);
  return <Pressable accessibilityRole="button" accessibilityState={{selected:on}} key={label}
   style={[s.choice,on&&s.on]} onPress={()=>pick(label)}>
   <Txt weight="semibold" style={[s.text,on&&s.active]}>{label}</Txt>
  </Pressable>;
 })}</View>);
}
function Group({name,value,form,change,children}){
 const write=form.writing;
 return <View style={s.group}>
  {write?<Pressable accessibilityRole="button" onPress={()=>change({...form,editing:form.editing===name?null:name})} style={s.review}>
   <Txt weight="bold">{name}</Txt><Txt style={s.value}>{value||'غير محدد'}  ‹</Txt>
  </Pressable>:<Txt weight="bold">{name}</Txt>}
  <View style={write&&form.editing!==name?s.hidden:s.group}>{children}</View>
 </View>;
}
function City({form:f,put,Field}){
 const [open,toggle]=useState(false);
 const pick=city=>{
  toggle(false);
  put('destination',{destination:city,suggestCity:!city,appointmentZone:''});
 };
 return <>
  <Grid items={['مدريد','إسطنبول','مدينة أخرى','اقترحوا لي']} selected={[f.suggestCity?'اقترحوا لي':f.destination]}
   pick={v=>{if(v==='مدينة أخرى')toggle(!open);else pick(v==='اقترحوا لي'?'':v)}}/>
  {open&&<>
   <Field label="إلى أين؟" value={f.destination} onChange={destination=>put('destination',{destination,appointmentZone:'',suggestCity:false})} placeholder="ابحث أو اكتب أي وجهة"/>
   <Grid items={search(f.destination)} cols={3} selected={[f.destination]} pick={pick}/>
  </>}
  {!open&&f.destination&&!['مدريد','إسطنبول'].includes(f.destination)&&<Txt>{f.destination}</Txt>}
  <Field label="مدينة المغادرة" placeholder="اختياري" value={f.origin??''} onChange={origin=>put('origin',{origin})}/>
 </>;
}
function Dates({form:f,put}){
 const [year,month]=localToday().split('-').map(Number);
 const months=Array.from({length:12},(_,i)=>monthYear(new Date(Date.UTC(year,month-1+i,1)).toISOString().slice(0,10)));
 const proposed=nextRange(f.tentative,localToday());
 const visible=f.openDates||!!(proposed&&f.writing&&f.editing==='تاريخ السفر');
 const apply=change=>{
  const next=range(f,{...proposed,...change});
  put('when',{...next,tentative:null,writtenWhen:null,when:'تاريخ محدد',openDates:!(next.startDate&&next.lastDate)});
 };
 const pick=v=>{
  if(v==='تاريخ محدد'){put('when',{writtenWhen:null,when:v,month:null,openDates:!f.openDates});return}
  put('when',{tentative:null,writtenWhen:null,when:v,startDate:'',lastDate:'',days:null,month:null,openDates:false});
 };
 return <>
  <Grid items={['تاريخ محدد','خلال شهر','مرن']} selected={[f.when]} pick={pick}/>
  {f.when==='خلال شهر'&&<Grid items={months} cols={3} selected={[f.month]} pick={v=>put('when',{writtenWhen:null,month:v})}/>}
  {visible&&proposed&&<Button title={'تأكيد '+fullDate(proposed.start)+' — '+fullDate(proposed.end)} onPress={()=>apply(proposed)}/>}
  {visible&&<TravelDates key={proposed?.start||'chosen'} min={localToday()} when={proposed||{start:f.startDate,end:f.lastDate}} put={apply}/>}
  {!!f.writtenWhen&&<Txt>{f.writtenWhen}</Txt>}
  {!!f.startDate&&<Txt weight="bold">{fullDate(f.startDate)} — {fullDate(f.lastDate)||'اختر العودة'}</Txt>}
 </>;
}
function UnknownAge({label,update}){
 const [open,toggle]=useState(false);
 return <>
  <Button variant="outline" title={label+' · ؟'} onPress={()=>toggle(!open)}/>
  {open&&<Grid cols={6} items={Array.from({length:18},(_,i)=>String(i))} selected={[]} pick={v=>update(Number(v))}/>}
 </>;
}
function Party({form:f,put}){
 const set=value=>put('party',{partySelected:true,...value});
 const family=f.party==='عائلة';
 const counted=f.partySelected&&(family||f.party==='أصدقاء');
 return <>
  <Grid items={['وحدي','زوجان','عائلة','أصدقاء']} selected={f.partySelected?[f.party]:[]} pick={party=>set({party,adults:party==='وحدي'?1:2,children:0,ages:[]})}/>
  {family&&!f.partySelected&&f.familyHint&&<Button title="تأكيد العدد والأعمار" onPress={()=>set({...f.familyHint,familyHint:null})}/>}
  {!f.writing&&f.party&&!f.partySelected&&<Txt>{partyLabel(f)}</Txt>}
  {counted&&<Stepper label="البالغون" min={1} max={20} value={f.adults} onChange={adults=>set({adults})}/>}
  {family&&counted&&<Stepper label="الأطفال" min={0} max={20} value={f.children} onChange={children=>set({children,ages:f.ages?.slice(0,children)})}/>}
  {Array.from({length:f.children},(_,i)=>{
   const ages=Array.from({length:f.children},(_,j)=>f.ages?.[j]??null);
   const update=value=>{ages[i]=value;set({ages})};
   return <View key={i} style={s.group}>
    {ages[i]===null?<UnknownAge label={'عمر الطفل '+(i+1)} update={update}/>:<>
     <Stepper label={'عمر الطفل '+(i+1)} min={0} max={17} value={ages[i]} onChange={update}/>
     <Button variant="quiet" title="العمر غير معروف" onPress={()=>update(null)}/>
    </>}
   </View>;
  })}
 </>;
}
const days={'3 أيام':3,'5 أيام':5,'أسبوع':7,'اقترحوا لي':null};
const toggle=(arr,v)=>arr.includes(v)?arr.filter(k=>k!==v):[...arr,v];
function Likes({form:f,put}){
 const labels=f.interests.map(k=>interests[k]);
 if(f.wholePace==='calm')labels.push('هدوء');
 return <Grid items={[...Object.values(interests),'هدوء']} cols={3} selected={labels} pick={v=>{
  if(v==='هدوء')put('pace',{wholePace:f.wholePace==='calm'?null:'calm'});
  else put('interests',{interests:toggle(f.interests,Object.keys(interests).find(k=>interests[k]===v))});
 }}/>;
}
function Booked({form:f,put,Field,Fixed}){
 const open=bookingChoices(f);
 const dated=Boolean(f.startDate&&f.lastDate);
 return <>
  <Grid items={['موعد ثابت','طيران','فندق']} selected={open} pick={v=>put('booked',{booked:toggle(open,v)})}/>
  {!open.includes('موعد ثابت')&&!!f.fixed?.length&&<Txt>الموعد الثابت باقٍ في الطلب. يمكنك حذفه من قائمة المواعيد.</Txt>}
  {(open.includes('موعد ثابت')||!!f.fixed?.length)&&(dated||f.fixed?.length?
   <Fixed key={dated?'dated':'flexible'} form={f} onChange={next=>put('fixed',{fixed:next.fixed})}/>:<Txt>حدّد تاريخي السفر لإضافة الموعد إلى الجدول، أو اذكره في وصفك.</Txt>)}
  {open.includes('طيران')&&<Field label="تفاصيل الطيران المحجوز" value={f.flightNote??''} onChange={flightNote=>put('flightNote',{flightNote})}/>}
  {open.includes('فندق')&&<Field label="تفاصيل الفندق المحجوز" value={f.hotelNote??''} onChange={hotelNote=>put('hotelNote',{hotelNote})}/>}
 </>;
}
function partyLabel(f){
 if(f.partySelected)return f.party+' · '+(f.adults+f.children);
 if(!f.familyHint)return f.party&&f.party+' · بانتظار التأكيد';
 const {adults,children,ages}=f.familyHint;
 return ['عائلة',adults===2?'بالغان':'بالغ واحد',children===2?'طفلان':'طفل واحد','العمر بالسنوات '+ages.join(' و'),'بانتظار التأكيد'].join(' · ');
}
function routeLabel(form){
 const {origin,destination}=form.routeHint??form;
 if(form.destinationHint)return (origin?'من '+origin+' إلى ':'')+form.destinationHint+' · بانتظار التأكيد';
 if(!origin)return destination;
 const label=destination?'من '+origin+' إلى '+destination:'من '+origin;
 return form.routeHint?label+' · بانتظار التأكيد':label;
}
export default function RequestChoices({form:f,onChange:change,Field,Fixed,More}){
 const notice=durationNotice(f);
 const hint=f.manual?.durationDays?null:f.durationHint;
 const durationLabel=hint?daysCount(hint)+' · من النص، غير مؤكدة':f.durationDays&&daysCount(f.durationDays);
 const put=(k,patch)=>change(manual(f,k,patch));
 const common={form:f,change},controls={form:f,put,Field};
 return <View style={s.body}>
  <Txt weight="bold" style={s.heading}>وين ودّك تروح؟</Txt>
  <Grid items={['أختار','أكتب']} selected={[f.writing?'أكتب':'أختار']} pick={v=>change({...f,writing:v==='أكتب'})}/>
  {f.writing&&<>
   <Field multiline label="رغباتك وقيود الرحلة" value={f.preferences??''} onChange={text=>change(infer(f,text))}
    placeholder="صف وجهتك ومن معك وما تحب…"/>
   <Txt weight="bold">هذا ما فهمناه</Txt>
  </>}
  <Group {...common} name="الوجهة" value={routeLabel(f)}><City {...controls}/></Group>
  {f.writing&&f.destinationHint&&<Button title="تأكيد الوجهة" onPress={()=>change(confirmDestination(f))}/>}
  {f.writing&&f.routeHint&&<Button title="تأكيد المسار" onPress={()=>change(confirmRoute(f))}/>}
  <Group {...common} name="تاريخ السفر" value={f.writtenWhen||f.month||[fullDate(f.startDate),fullDate(f.lastDate)].filter(Boolean).join(' — ')||f.when}><Dates {...controls}/></Group>
  {!!notice&&<Txt weight="semibold">{notice}</Txt>}
  {!(f.startDate&&f.lastDate)&&<Group {...common} name="كم المدة؟" value={durationLabel}>
   {!!hint&&<Button variant="outline" title={'تأكيد المدة · '+daysCount(hint)} onPress={()=>put('durationDays',{durationDays:hint})}/>}
   <Grid items={Object.keys(days)} selected={Object.keys(days).filter(k=>days[k]===f.durationDays)} pick={key=>put('durationDays',{durationDays:days[key]})}/>
   {!!f.durationDays&&<Stepper label="مدة الرحلة بالأيام" min={1} max={14} value={f.durationDays} onChange={durationDays=>put('durationDays',{durationDays})}/>}
  </Group>}
  <Group {...common} name="من معك؟" value={partyLabel(f)}><Party {...controls}/></Group>
  <Group {...common} name="وش تحب؟" value={[...f.interests.map(k=>interests[k]),f.wholePace==='calm'&&'هدوء'].filter(Boolean).join('، ')}><Likes {...controls}/></Group>
  <Group {...common} name="عندك شيء محجوز؟" value={bookingSummary(f)}><Booked {...controls} Fixed={Fixed}/></Group>
  <More form={f} onChange={change}/>
 </View>;
}
const s=StyleSheet.create({
 heading:{fontSize:26,color:c.header},body:{gap:14},group:{gap:6},row:{flexDirection:'row-reverse',gap:5},
 choice:{flex:1,minWidth:0,minHeight:44,padding:3,borderWidth:1,borderColor:'#d8d0c3',borderRadius:11,backgroundColor:c.surface,justifyContent:'center'},
 text:{textAlign:'center',fontSize:14},on:{backgroundColor:c.primary,borderColor:c.primary},active:{color:c.surface},
 review:{flexDirection:'row-reverse',gap:8,alignItems:'center',backgroundColor:c.surface,borderRadius:12,padding:12},
 value:{flex:1,color:c.primary},hidden:{display:'none'}
});
