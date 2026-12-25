// The model-authored program (#21 / #485): the model's order and times, shown as they are.
// Used for the new-trip draft (with saving below it) and for a saved trip opened from «رحلاتي».
// Facts are worded by reference-plan-view.cjs only; this file lays them out.
import React from 'react';
import {Linking,Pressable,StyleSheet,View} from 'react-native';
import VisitCover from './VisitCover';
import DayNavigation from './DayNavigation';
import {Banner,Card,DayChips,Txt} from './components';
const {color:c,space,size}=require('./tokens.cjs');

const {dayChoices,dayNotices}=require('./program-days.cjs');
const TONE={warn:c.warnFg,info:c.text,muted:c.muted};
// «10:00–11:30» inside Arabic text is otherwise shown reversed (11:30–10:00): isolate it left to right.
const ltr=text=>`\u2066${text}\u2069`;

// One card per activity (#21 UX review): when, how long, where, and what is still unchecked.
export function Visit({v,onOpen}){
 const facts=[v.length,v.opening,v.price,v.availability].filter(Boolean);
 return <View testID="schedule-visit" style={s.card} accessibilityLabel={`${v.time} ${v.title}`}>
  {v.media&&<VisitCover media={v.media}/>}
  <View style={s.top}>
   <Txt style={s.time}>{ltr(v.time)}</Txt>
   {v.fixed&&<Txt style={s.pill}>موعدك الثابت</Txt>}
  </View>
  <Txt weight="bold" style={s.title}>{v.title}</Txt>
  {v.place!==''&&v.place!==v.title&&<Txt style={s.muted}>{v.place}</Txt>}
  {v.address&&<Txt style={s.caption}>{v.address}</Txt>}
  {facts.length>0&&<Txt style={s.facts}>{facts.map(t=>ltrIfClock(t)).join(' · ')}</Txt>}
  {v.about&&<Txt style={s.about}>{v.about}</Txt>}
  {v.status&&<Txt style={[s.caption,{color:TONE[v.status.tone]??c.muted}]}>{v.status.text}</Txt>}
  {v.media?.lines.map((line,i)=><Txt key={i} style={s.caption}>{line}</Txt>)}
  {v.media?.sources.map((url,i)=><Pressable key={url} accessibilityRole="link" style={s.link} onPress={()=>Linking.openURL(url).catch(()=>{})}>
   <Txt style={s.linkText}>مصدر النشاط {i+1} · {new URL(url).hostname}</Txt>
  </Pressable>)}
  {onOpen&&<Pressable style={s.link} accessibilityRole="button" onPress={onOpen}>
   <Txt style={s.linkText}>تفاصيل الزيارة · {v.title}</Txt>
  </Pressable>}
  {(v.map||v.source)&&<View style={s.actions}>
   {v.map&&<Pressable accessibilityRole="link" accessibilityLabel={`افتح ${v.title} في الخرائط`} onPress={()=>Linking.openURL(v.map).catch(()=>{})} style={s.link}>
    <Txt style={s.linkText}>افتح في الخرائط</Txt>
   </Pressable>}
   {v.source&&<Pressable accessibilityRole="link" accessibilityHint="يفتح المصدر الرسمي" onPress={()=>Linking.openURL(v.source.url).catch(()=>{})} style={s.link}>
    <Txt style={s.linkText}>المصدر: {v.source.label}</Txt>
   </Pressable>}
  </View>}
 </View>;
}
// «يفتح 09:00–17:00» keeps its times in order inside Arabic text.
const ltrIfClock=t=>t.replace(/\d{2}:\d{2}–\d{2}:\d{2}/,m=>ltr(m));
function Leg({l}){
 if(l.unverified){return <View style={s.unknown}><Txt weight="bold">{l.text}</Txt><Txt>{l.note}</Txt></View>}
 return <View testID={l.main?"schedule-main":"schedule-leg"} style={s.leg} accessibilityLabel={['انتقال',l.text,l.window,l.note,l.stop].filter(Boolean).join(' ')}>
  <View style={s.legLine}/>
  <View style={s.grow}>
   <Txt style={s.muted}>{l.text}</Txt>
   {l.window&&<Txt style={s.caption}>{l.window}</Txt>}
   {l.note&&<Txt style={s.caption}>{l.note}</Txt>}
   {l.stop&&<Txt weight="semibold" style={s.facts}>{l.stop}</Txt>}
  </View>
 </View>;
}

const {cityStops}=require('./whole-journey.cjs');
function nightCount(n){
 if(!n)return 'لا مبيت مدرج';
 if(n===1)return 'ليلة واحدة';
 if(n===2)return 'ليلتان';
 return n+(n<=10?' ليالٍ':' ليلة');
}
function CityOverview({journey,onSelect}){
 const stops=cityStops(journey);
 if(stops.length<2)return null;
 return <View style={s.gap}>
  <Txt weight="semibold" accessibilityRole="header">محطات الرحلة</Txt>
  <View style={s.actions}>
   {stops.map(row=><Pressable key={row.dayId} accessibilityRole="button" accessibilityHint="يفتح أول يوم في المحطة"
    onPress={()=>onSelect(row.dayId)} style={[s.notice,s.stop]}>
    <Txt weight="semibold" style={s.linkText}>{row.city} · {row.overnightCity?'المبيت في '+row.overnightCity:nightCount(row.nights)}</Txt>
    {row.returnNight!=null&&<Txt style={s.facts}>تشمل مبيت اليوم {row.returnNight} بعد العودة</Txt>}
    <Txt style={s.facts}>{row.start===row.end?'اليوم '+row.start:'من اليوم '+row.start+' إلى '+row.end}</Txt>
   </Pressable>)}
  </View>
 </View>;
}

import JourneyOptions from './JourneyOptions';
export default function ReferencePlan({view,journey,datedJourney,reviewOnly=false,requestId}){
 const [dayId,setDayId]=React.useState(null);
 const anchor=React.useRef(null);
 const {selected,chips}=dayChoices(view.days,dayId);
 const multi=chips.length>1;
 const choose=id=>{
  setDayId(id);
  requestAnimationFrame(()=>anchor.current?.scrollIntoView?.({block:'start'}));
 };
 return <View style={s.gap}>
  {view.summary&&<Banner tone="info" text={view.summary}/>}
  {view.issues.forTraveler.length>0&&<Card style={s.gap}>
   <Txt weight="bold" accessibilityRole="header" aria-level={2}>{reviewOnly?'ملاحظات المراجعة':'يحتاج إجراء منك'}</Txt>
   {view.issues.forTraveler.map(i=><Txt key={i.code+(i.activityId??i.dayId??'')}>{i.text}</Txt>)}
  </Card>}
  {selected&&<View style={s.gap}>
   {multi&&<CityOverview journey={datedJourney??journey} onSelect={choose}/>}
   {multi&&<DayOverview days={view.days} inline={view.issues.inline} onSelect={choose}/>}
   <View ref={anchor} style={s.strip}>
    {multi&&<DayChips chips={chips} onSelect={choose}/>}
   </View>
   <JourneyOptions requestId={requestId} journey={journey} datedJourney={datedJourney} dayId={selected.id}/>
   <ProgramDay d={selected} inline={view.issues.inline}/>
   <DayNavigation chips={chips} onSelect={choose}/>
  </View>}
 </View>;
}

function DayOverview({days,inline,onSelect}){
 const groups=dayNotices(days,inline);
 if(!groups.length)return null;
 return <View style={s.gap}>
  <Txt weight="semibold">مواعيد وتنبيهات الرحلة</Txt>
  {groups.map(group=><Pressable key={group.id} accessibilityRole="button" onPress={()=>onSelect(group.id)} style={s.notice}>
   <Txt weight="semibold" style={s.linkText}>اليوم {group.number} · عرض التفاصيل</Txt>
   {group.notices.map((note,i)=><Txt key={note.text+i} style={s.facts}>
    {note.time?`موعدك الثابت · ${ltr(note.time)} · `:''}{note.text}
   </Txt>)}
  </Pressable>)}
 </View>;
}

function ProgramDay({d,inline}){
 return <Card style={s.gap}>
   <Txt weight="bold" accessibilityRole="header" aria-level={2}>{d.label} · {d.city}</Txt>
   <Txt style={s.caption}>{d.transferLabel && d.transferLabel+' · نطاق اليوم '}{ltr(d.hours)} · {d.start===d.end?d.start:`من ${d.start} إلى ${d.end}`}</Txt>
   {d.items.map(it=>it.type==='visit'?<Visit key={it.id} v={it}/>:<Leg key={it.id} l={it}/>)}
   {inline.filter(i=>i.dayId===d.id).map(i=><Txt key={i.code+(i.activityId??'')} style={s.caption}>{i.text}</Txt>)}
   {d.freeTime&&<Txt style={s.muted}>{d.freeTime}</Txt>}
   {d.options.length>0&&<View style={s.options}>
    <Txt weight="semibold">خيارات مبدئية</Txt>
    {d.options.map(o=><View key={o.id}>
     <Txt>{o.title}{o.at?` · ${ltr(o.at)}`:''}</Txt>
     {o.place!==''&&<Txt style={s.caption}>{o.place}</Txt>}
     <Txt style={s.caption}>{o.line}</Txt>
    </View>)}
   </View>}
  </Card>;
}

const s=StyleSheet.create({
 strip:{backgroundColor:c.header,borderRadius:14,overflow:'hidden'},
 stop:{flexGrow:1,flexBasis:150,maxWidth:'100%'},
 notice:{backgroundColor:c.primarySoft,borderRadius:12,padding:space.md,minHeight:44,gap:3},
 gap:{gap:8},grow:{flex:1,gap:2},
 card:{gap:8,padding:space.md,borderRadius:18,borderWidth:1,borderColor:c.border,backgroundColor:c.surface},
 top:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:8},
 time:{backgroundColor:c.primarySoft,color:c.primary,fontSize:size.md,paddingHorizontal:10,paddingVertical:5,borderRadius:10,fontWeight:'600'},
 title:{fontSize:size.md+1},
 pill:{color:c.primary,fontSize:size.xs+1},
 facts:{color:c.text,fontSize:size.sm},
 about:{color:c.text,fontSize:size.sm,lineHeight:20},
 actions:{flexDirection:'row',flexWrap:'wrap',gap:12},
 unknown:{borderStyle:"dashed",borderWidth:1,borderColor:c.border,padding:12,borderRadius:12},
 leg:{flexDirection:'row',alignItems:'stretch',gap:10,paddingVertical:2,paddingHorizontal:space.md},
 legLine:{width:2,borderRadius:1,backgroundColor:c.border},
 link:{minHeight:44,justifyContent:'center'},
 linkText:{color:c.primary,fontSize:size.sm},
 options:{gap:6,paddingTop:10,borderTopWidth:1,borderTopColor:c.border},
 muted:{color:c.muted,fontSize:size.sm},caption:{color:c.muted,fontSize:size.xs+1},
});
