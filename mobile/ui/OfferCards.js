import React,{useState} from 'react';
import {Linking,Pressable,StyleSheet,View} from 'react-native';
import {Txt} from './components';
import VisitCover from './VisitCover';
const {color:c,size}=require('./tokens.cjs');
const {choices,sourcesFor,stayEstimate,comparison,travelTime}=require('./offer-cards.cjs');

function Times({segment}){
 return <View style={s.route}>
  {[[segment.fromPlace,segment.departAt,'المغادرة'],[segment.toPlace,segment.arriveAt,'الوصول']].map(([place,stamp,label])=>
   <View key={label} style={s.side}>
    <Txt style={s.muted}>{label}</Txt>
    <Txt weight="bold" style={s.strong}>{place?.name||'غير محدد'}</Txt>
    <Txt>{travelTime(stamp)}</Txt>
   </View>)}
 </View>;
}
function Stay({group,item,journey,line}){
 const city=journey.stops.find(stop=>stop.id===group.stopId)?.city;
 const total=stayEstimate(group,item.pricePerNight);
 return <>
  <VisitCover media={{groupId:group.id,optionId:item.id,city,title:item.name}}/>
  <Txt><Txt weight="bold" style={s.strong}>{item.name}</Txt>{line.slice(item.name.length)}</Txt>
  {!item.address&&<Txt style={s.muted}>العنوان غير محدد</Txt>}
  {item.id===group.chosenOptionId&&<Txt style={s.tag}>الخيار الوارد في البرنامج</Txt>}
  {item.roomType&&<Txt>الغرفة · {item.roomType}</Txt>}
  {item.recommendationReason&&<Txt>{item.recommendationReason}</Txt>}
  {!!total&&<Txt weight="semibold">{total}</Txt>}
 </>;
}
function Travel({item,alternative}){
 const flight=item.mode==='flight';
 const info=[item.airline,item.flightNumber,item.cabinClass].filter(Boolean);
 return <>
  <Txt weight="bold" style={s.strong}>{alternative?'بديل':'المسار المقترح'}{flight?' · طيران':''}</Txt>
  {info.length>0&&<Txt>{info.join(' · ')}</Txt>}
  {!alternative&&!!(item.departAt||item.arriveAt)&&<Times segment={item}/>}
  {alternative&&!item.departAt&&!item.arriveAt&&<Txt style={s.muted}>وقت البديل غير مؤكد</Txt>}
  {Number.isInteger(item.stopCount)&&<Txt>{item.stopCount===0?'مباشر':'عدد التوقفات · '+item.stopCount}</Txt>}
 </>;
}
function Sources({urls}){
 if(!urls.length)return <Txt style={s.muted}>لم يرد مصدر لهذا الخيار</Txt>;
 return urls.map(url=><Pressable key={url} accessibilityRole="link" onPress={()=>Linking.openURL(url).catch(()=>{})}>
  <Txt style={s.link}>مصدر الخيار · {new URL(url).hostname}</Txt>
 </Pressable>);
}
function Compare({set,journey,requestId}){
 const pref=comparison(requestId,set,()=>window.sessionStorage);
 const [index,setIndex]=useState(pref.read);
 const stay=set.kind==='stay';
 function select(i){
  const next=i===index?null:i;
  setIndex(next);
  pref.write(next);
 }
 return <View style={s.grid}>
  {set.items.map(({item,lines},i)=><View testID={stay?'stay-option':'travel-option'} key={item.id??i} style={[s.option,index===i&&s.selected]}>
   {stay?<Stay group={set.group} item={item} journey={journey} line={lines[0]}/>:<Travel item={item} alternative={i>0}/>}
   {!stay&&lines.map((line,n)=><Txt key={n}>{line}</Txt>)}
   <Sources urls={sourcesFor(journey,set,i)}/>
   <Txt style={s.muted}>تحقّق من التوفر والسعر قبل الحجز</Txt>
   <Pressable accessibilityRole="button" accessibilityState={{selected:index===i}} onPress={()=>select(i)} style={[s.choose,index===i&&s.chosen]}>
    <Txt weight="semibold" style={{color:index===i?c.onHeader:c.primary}}>{index===i?'اختياري · إلغاء التفضيل':'أفضّل هذا الخيار'}</Txt>
   </Pressable>
  </View>)}
 </View>;
}
export default function OfferCards({row,journey,requestId}){
 const sets=choices(row);
 const lines=sets.length?row.lines.slice(0,row.lines.length-sets.flatMap(set=>set.items.flatMap(entry=>entry.lines)).length):row.lines;
 return <View style={s.group}>
  <Txt weight="bold" style={s.heading}>{row.title}</Txt>
  {lines.map((line,i)=><Txt key={i}>{line}</Txt>)}
  {sets.length>0&&<Txt style={s.muted}>تفضيل للمقارنة في هذا التبويب فقط. لا يغيّر الجدول ولا ينفّذ حجزًا.</Txt>}
  {sets.map(set=><Compare key={JSON.stringify([requestId,set.kind,set.id])} {...{set,journey,requestId}}/>)}
 </View>;
}
const s=StyleSheet.create({
 group:{gap:7,marginTop:8},heading:{color:c.primary,fontSize:size.lg},
 grid:{flexDirection:'row-reverse',flexWrap:'wrap',gap:12},
 option:{flexGrow:1,flexBasis:260,maxWidth:'100%',minWidth:0,gap:9,borderRadius:18,borderColor:c.border,borderWidth:1,padding:12,backgroundColor:c.surface},
 selected:{borderColor:c.primary,backgroundColor:c.primarySoft},
 route:{flexDirection:'row-reverse',flexWrap:'wrap',gap:8},side:{flexGrow:1,flexBasis:110,minWidth:0},
 strong:{fontSize:size.lg,color:c.header},muted:{fontSize:size.sm,color:c.muted},
 link:{color:c.primary,textDecorationLine:'underline'},tag:{color:c.primary,fontSize:size.sm},
 choose:{marginTop:'auto',minHeight:44,alignItems:'center',justifyContent:'center',borderColor:c.primary,borderWidth:1,borderRadius:12},chosen:{backgroundColor:c.primary}
});
