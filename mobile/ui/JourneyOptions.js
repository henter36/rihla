import OfferCards from './OfferCards';
import LocalPhoto from './LocalPhoto';
import React from 'react';
import {Linking,Pressable} from 'react-native';
import {Banner,Card,Txt} from './components';
import {useResultSource} from './fixture-context';
const {cityArt}=require('./local-art.cjs');
const {sourceNote}=require('./unified-fixture-client.cjs');
const {journeyRows,datedJourneyRows}=require('./whole-journey.cjs');

function SourceLink({url}){
 return <Pressable accessibilityRole="link" onPress={()=>Linking.openURL(url).catch(()=>{})}>
  <Txt style={{textDecorationLine:'underline'}}>{url}</Txt>
 </Pressable>;
}
function ModelDetails({entries}){
 if(!entries?.length)return null;
 return <>
  <Txt weight="bold" accessibilityRole="header">تفاصيل ومصادر تحتاج تحققًا</Txt>
  <Txt>وردت هذه المعلومات في الاقتراح. تحقّق من الأسعار والأوقات والتوفر قبل الحجز.</Txt>
  {entries.map(({title,lines,sources},i)=><React.Fragment key={i+title}>
   <Txt weight="semibold">{title}</Txt>
   {lines.map((line,n)=><Txt key={n+line}>{line}</Txt>)}
   {sources.map(url=><SourceLink key={url} url={url}/>)}
  </React.Fragment>)}
 </>;
}
export default function JourneyOptions({journey,datedJourney,dayId,requestId}){
 const source=sourceNote(useResultSource());
 if(!journey&&!datedJourney)return null;
 const rows=datedJourney?datedJourneyRows(datedJourney,dayId):journeyRows(journey,dayId,{timeline:true,cards:true});
 const day=journey?.referencePlan?.days.find(d=>d.id===dayId);
 // Neither journey contract supplies a trip total. Alternatives can overlap
 // and prices use different currencies and units. Never sum them here.
 return <Card style={{gap:8}}>
  {day&&<LocalPhoto art={cityArt(day.city,day.zone)} label={day.city}/>}
  {source&&<Banner tone={source.tone} text={source.text}/>}
  <Txt weight="bold" accessibilityRole="header">{rows.length?'خيارات السفر والمبيت':'تكلفة الرحلة'}</Txt>
  <Txt weight="semibold">إجمالي تكلفة الرحلة غير محسوم</Txt>
  <Txt>الأسعار المتاحة تخص خيارات منفردة. لا يمكن تأكيد أن الرحلة ضمن الميزانية.</Txt>
  {rows.length>0&&<Txt>المواعيد محلية. الاقتراحات لا تضمن السعر أو التوفر، ولا تنفّذ حجزًا.</Txt>}
  {rows.map((row,index)=><OfferCards key={index+row.title} {...{row,journey,requestId}}/>)}
  <ModelDetails entries={journey?.modelDetails?.find(d=>d.dayId===dayId)?.entries}/>
 </Card>;
}
