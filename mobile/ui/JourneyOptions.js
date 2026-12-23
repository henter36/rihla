import React from 'react';
import {Banner,Card,Txt} from './components';
import {useResultSource} from './fixture-context';
const {sourceNote}=require('./unified-fixture-client.cjs');
const {journeyRows,datedJourneyRows}=require('./whole-journey.cjs');

export default function JourneyOptions({journey,datedJourney,dayId}){
 const source=sourceNote(useResultSource());
 if(!journey&&!datedJourney)return null;
 const rows=datedJourney?datedJourneyRows(datedJourney,dayId):journeyRows(journey,dayId,{timeline:true});
 if(!rows.length)return source?<Banner tone={source.tone} text={source.text}/>:null;
 return <Card style={{gap:8}}>
  {source&&<Banner tone={source.tone} text={source.text}/>}
  <Txt weight="bold" accessibilityRole="header">خيارات السفر والمبيت</Txt>
  <Txt>المواعيد محلية. الاقتراحات لا تضمن السعر أو التوفر، ولا تنفّذ حجزًا.</Txt>
  {rows.map((row,index)=><React.Fragment key={index+row.title}>
   <Txt weight="semibold">{row.title}</Txt>
   {row.lines.map((line,i)=><Txt key={i+line}>{line}</Txt>)}
  </React.Fragment>)}
 </Card>;
}
