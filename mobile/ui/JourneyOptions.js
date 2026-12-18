import React from 'react';
import {Card,Txt} from './components';
const {journeyRows}=require('./whole-journey.cjs');

export default function JourneyOptions({journey,dayId}){
 const rows=journeyRows(journey,dayId);
 if(!rows.length)return null;
 return <Card style={{gap:8}}>
  <Txt weight="bold" accessibilityRole="header">خيارات السفر والمبيت</Txt>
  <Txt>المواعيد محلية. الاقتراحات لا تضمن السعر أو التوفر، ولا تنفّذ حجزًا.</Txt>
  {rows.map((row,index)=><React.Fragment key={index+row.title}>
   <Txt weight="semibold">{row.title}</Txt>
   {row.lines.map((line,i)=><Txt key={i+line}>{line}</Txt>)}
  </React.Fragment>)}
 </Card>;
}
