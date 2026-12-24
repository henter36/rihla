import React from 'react';
import {Banner,Card,Txt} from './components';
import {useResultSource} from './fixture-context';
const {sourceNote}=require('./unified-fixture-client.cjs');
const {journeyRows,datedJourneyRows}=require('./whole-journey.cjs');

export default function JourneyOptions({journey,datedJourney,dayId}){
 const source=sourceNote(useResultSource());
 if(!journey&&!datedJourney)return null;
 const rows=datedJourney?datedJourneyRows(datedJourney,dayId):journeyRows(journey,dayId,{timeline:true});
 // Neither journey contract supplies a trip total. Alternatives can overlap
 // and prices use different currencies and units. Never sum them here.
 return <Card style={{gap:8}}>
  {source&&<Banner tone={source.tone} text={source.text}/>}
  <Txt weight="bold" accessibilityRole="header">{rows.length?'خيارات السفر والمبيت':'تكلفة الرحلة'}</Txt>
  <Txt weight="semibold">إجمالي تكلفة الرحلة غير محسوم</Txt>
  <Txt>الأسعار المتاحة تخص خيارات منفردة. لا يمكن تأكيد أن الرحلة ضمن الميزانية.</Txt>
  {rows.length>0&&<Txt>المواعيد محلية. الاقتراحات لا تضمن السعر أو التوفر، ولا تنفّذ حجزًا.</Txt>}
  {rows.map((row,index)=><React.Fragment key={index+row.title}>
   <Txt weight="semibold">{row.title}</Txt>
   {row.lines.map((line,i)=><Txt key={i+line}>{line}</Txt>)}
  </React.Fragment>)}
 </Card>;
}
