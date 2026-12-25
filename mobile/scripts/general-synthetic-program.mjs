// Deterministic V4 rehearsal claims derived only from the submitted form.
// This example exercises the traveler flow, not geographic or booking quality.
import {referenceWholeInput} from '../../server/reference-whole-input.mjs';

import {rawPlan} from '../../tests/helpers/reference-whole-model-fixture.mjs';
import {zoneFor} from '../ui/new-trip-model.cjs';

const unknown={basis:'unknown',citations:[]};
const place=name=>({name,address:null,identity:unknown,location:unknown});
const pad=n=>String(n).padStart(2,'0');
const dateAt=(start,i)=>new Date(Date.parse(start)+i*86400000).toISOString().slice(0,10);
const minutes=stamp=>Number(stamp.slice(11,13))*60+Number(stamp.slice(14,16));
export function localStamp(day,m){
 const time=pad(Math.floor(m/60))+':'+pad(m%60);
 const local=day.date+'T'+time+':00';
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:day.zone,timeZoneName:'longOffset'}).formatToParts(new Date(local+'Z'));
 const offset=parts.find(p=>p.type==='timeZoneName').value.slice(3)||'Z';
 const stamp=local+offset;
 const clock=new Intl.DateTimeFormat('en-GB',{timeZone:day.zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 if(clock.format(new Date(stamp))!==time)throw new Error('LOCAL_TIME_UNRESOLVED');
 return stamp;
}
function makeLegs(template,day){
 const path=[day.id+':start',...day.visits.map(v=>v.id),day.id+':end'];
 return path.slice(1).map((toId,i)=>{
  const prev=day.visits[i-1];
  const margin=prev?.kind==='place'?15:0;
  const start=prev?prev.start+prev.durationMinutes+margin:day.start;
  return {...template,id:day.id+'-leg'+i,mode:'walk',fromId:path[i],toId,
   departAt:localStamp(day,start),arriveAt:localStamp(day,start+10),durationMinutes:10};
 });
}
function visitsFor(template,day,appointments){
 const visits=appointments.filter(a=>a.date===day.date).map((a,i)=>({...template,id:day.id+'-fixed'+i,
  kind:'protected',protectedActivityId:a.id,title:a.title,place:place(a.place),start:a.start,durationMinutes:a.durationMinutes}));
 for(let start=Math.max(600,day.start+15);start+75<=day.end;start+=15){
  if(!visits.every(v=>start+75<=v.start||start>=v.start+v.durationMinutes+15))continue;
  visits.push({...template,id:day.id+'-visit',title:'زيارة تجريبية في '+day.city,place:place(day.city),
   kind:'place',protectedActivityId:null,start,durationMinutes:45,
   summary:{text:'وصف تجريبي للزيارة',fact:{basis:'source_reported',citations:[{url:'https://example.invalid/visit',quote:'وصف تجريبي للزيارة'}]}}});
  break;
 }
 return visits.sort((a,b)=>a.start-b.start);
}
function buildDay(template,stop,context,scenario,i,{hotel,edge},dayIndex){
 const date=dateAt(stop.arrivalDate,i),first=i===0,last=date===stop.departureDate;
 const window=context.modelInput.planning.visitWindow;
 let {start,end}=window;
 for(const fixed of context.ownedAppointments.filter(a=>a.date===date)){
  if(window.startBasis==='default')start=Math.max(0,Math.min(start,fixed.start-15));
  if(window.endBasis==='default')end=Math.min(1439,Math.max(end,fixed.start+fixed.durationMinutes+15));
 }
 if(scenario?.arrival?.earliest.startsWith(date))start=Math.max(start,minutes(scenario.arrival.earliest)+15);
 if(scenario?.departure?.latest.startsWith(date))end=Math.min(end,minutes(scenario.departure.latest)-15);
 if(start>=end)return null;
 const day={...template,id:'day'+dayIndex,date,city:stop.city,zone:stop.zone,start,end,
  startPlace:first?edge:hotel,endPlace:last?edge:hotel,preliminaryOptions:[],freeTimeNote:null};
 day.visits=visitsFor(template.visits[0],day,context.ownedAppointments);
 day.legs=makeLegs(template.legs[0],day);
 return day;
}
function segment(id,role,fromStopId,toStopId){
 return {id,role,fromStopId,toStopId,fromPlace:null,toPlace:null,mode:null,departAt:null,arriveAt:null,
  timing:unknown,durationMinutes:null,duration:unknown,cost:null,costEvidence:unknown,alternatives:[
   {mode:'rail',durationMinutes:null,duration:unknown,cost:null,costEvidence:unknown,note:'بديل تجريبي غير مؤكد'}
  ],note:null};
}
function exampleCrossing(origin,first,scenario){
 if(!scenario?.dateLineCrossing||!origin?.zone||scenario.arrival)return null;
 const departAt=localStamp({date:first.arrivalDate,zone:origin.zone},1140);
 const arriveAt=localStamp({date:first.arrivalDate,zone:first.zone},480);
 const durationMinutes=(Date.parse(arriveAt)-Date.parse(departAt))/60000;
 if(durationMinutes<=0)return null;
 return {...segment('example-out','outbound','origin',first.id),departAt,arriveAt,durationMinutes,
  timing:unknown,duration:unknown,
  note:'مثال اصطناعي لعبور خط التاريخ، لا يمثل رحلة متاحة'};
}
function addStop(result,stop,context,scenario,offset,count,template){
 const {days,journey:j}=result,previous=j.stops.at(-1);
 if(previous)j.intercity.push(segment('transfer-'+stop.id,'intercity',previous.id,stop.id));
 j.stops.push(stop);
 const edge=place('نقطة الانتقال غير محددة');
 const hotel=place(context.modelInput.planning.basePlace??'مبيت غير محدد');
 const nights=Array.from({length:count-1},(_,i)=>dateAt(stop.arrivalDate,i));
 const group={id:'stay-'+stop.id,stopId:stop.id,nights,options:[],chosenOptionId:null};
 if(nights.length)j.lodging.push(group);
 for(let i=0;i<count;i++){
  const day=buildDay(template,stop,context,scenario,i,{hotel,edge},offset+i);
  if(!day){j.pendingTravelDates.push(dateAt(stop.arrivalDate,i));continue}
  days.push(day);
  j.dayBindings.push({dayId:day.id,stopId:stop.id,lodgingGroupId:nights.includes(day.date)?group.id:null});
 }
}
// Exercise a same-day return with unresolved transfer clocks and the raw
// endpoint vocabulary accepted by the host. No case ID or profile is read.
function addExcursion(result,base,city,day,context,template){
 const j=result.journey;
 const away={id:'away-'+base.id,city,country:null,zone:base.zone,arrivalDate:day.date,departureDate:day.date};
 j.stops.push(away);
 j.intercity.push(segment('there-'+base.id,'intercity',base.id,away.id),segment('back-'+base.id,'intercity',away.id,base.id));
 j.dayBindings.find(b=>b.dayId===day.id).stopId=away.id;
 day.city=city;
 day.startPlace=place('بداية الزيارة غير محددة');
 day.endPlace=place('نهاية الزيارة غير محددة');
 day.visits=visitsFor(template.visits[0],day,context.ownedAppointments);
 day.legs=makeLegs(template.legs[0],day);
}
function dayReturn(result,context,scenario,cities,zone,template){
 const {startDate}=context.modelInput;
 const {days,journey:j}=result;
 let previous=null,offset=0;
 for(let i=0;i<cities.length;i+=3){
  const count=Math.ceil((context.tripDays-offset)*3/(cities.length-i));
  const base={id:'base'+i,city:cities[i],country:null,zone,arrivalDate:dateAt(startDate,offset),departureDate:dateAt(startDate,offset+count-1)};
  addStop(result,base,context,scenario,offset,count,template);
  if(previous)j.intercity.at(-1).fromStopId=previous.id;
  const day=days.find(d=>d.date===dateAt(startDate,offset+1));
  if(!day)throw new Error('Missing excursion day');
  addExcursion(result,base,cities[i+1],day,context,template);
  previous=base;
  offset+=count;
 }
 j.outbound={stopId:j.stops[0].id,place:null,segment:null};
 j.return={stopId:previous.id,place:null,segment:null};
 for(const d of days){
  for(const leg of d.legs){
   if(leg.fromId===d.id+':start')leg.fromId='start';
   if(leg.toId===d.id+':end')leg.toId='end';
   leg.departAt=null;
   leg.arriveAt=null;
  }
 }
 return result;
}
function journeyClaims(input,context,scenario){
 const template=rawPlan().days[1];
 const zone=input.planning.zone||zoneFor(input.destination);
 if(!zone)throw new Error('TIME_ZONE_UNRESOLVED');
 const origin=input.origin?{city:input.origin,country:input.originCountry??null,zone:zoneFor(input.origin)}:null;
 const returnCity=scenario?.returnCity?{city:scenario.returnCity,country:null,zone:zoneFor(scenario.returnCity)}:null;
 const j={origin,returnCity,stops:[],intercity:[],lodging:[],dayBindings:[],pendingTravelDates:[],estimatedTotalCost:null};
 const result={schemaVersion:4,result:'plan',question:null,days:[],journey:j};
 const cities=input.destination.split(/[،,→]| و/u).map(city=>city.trim()).filter(city=>city.length);
 if(!cities.length||cities.length>context.tripDays)throw new Error('REHEARSAL_STOPS_UNRESOLVED');
 if(cities.length%3===0&&cities.every((city,i)=>i%3!==0||(city===cities[i+2]&&city!==cities[i+1]))){
  return dayReturn(result,context,scenario,cities,zone,template);
 }
 let cursor=0;
 for(const [i,city] of cities.entries()){
  const count=Math.ceil((context.tripDays-cursor)/(cities.length-i));
  const stop={id:'stop'+i,city,country:null,zone,arrivalDate:dateAt(input.startDate,cursor),departureDate:dateAt(input.startDate,cursor+count-1)};
  addStop(result,stop,context,scenario,cursor,count,template);
  cursor+=count;
 }
 const first=j.stops[0];
 j.outbound={stopId:first.id,place:null,segment:exampleCrossing(origin,first,scenario)};
 j.return={stopId:j.stops.at(-1).id,place:null,segment:null};
 return result;
}
export function syntheticProgram(input){
 const {travelerScenario,...submitted}=input;
 const context=referenceWholeInput(submitted,{rehearsal:true});
 const claims=journeyClaims(submitted,context,travelerScenario);
 return {claims,context:{input,ownedAppointments:context.ownedAppointments}};
}

// The free operator test sees only the model request the real builder emitted.
function exampleReturn(claims,input,arrivalDay){
 const j=claims.journey,last=j.stops.at(-1);
 j.returnCity={...j.origin};
 const departAt=localStamp({date:input.endDate,zone:last.zone},1080);
 const date=dateAt(input.endDate,1);
 const arriveAt=localStamp({date,zone:j.origin.zone},1320);
 j.return.segment={...segment('back','return',last.id,'return_city'),mode:'flight',departAt,arriveAt,
  durationMinutes:(Date.parse(arriveAt)-Date.parse(departAt))/60000};
 if(!arrivalDay)return;
 const day={...claims.days.at(-1),date,id:'arrival',city:j.origin.city,zone:j.origin.zone,start:1320,end:1380,
  visits:[],legs:[],startPlace:place('نقطة الوصول'),endPlace:place('نهاية الرحلة')};
 day.legs=makeLegs(rawPlan().days[1].legs[0],day);
 claims.days.push(day);
 j.dayBindings.push({dayId:day.id,stopId:'return_city',lodgingGroupId:null});
}
export function testOperatorResponse(body,{nextDay=false,arrivalDay=false,missingLeg=false,cards=false}={}){
 const submitted=JSON.parse(body.input);
 const flexible=body.text.format.name==='rihla_reference_general_flexible_v4';
 const durationDays=submitted.durationDays??3;
 const first=submitted.startDate??(submitted.endDate?dateAt(submitted.endDate,1-durationDays):'2027-06-05');
 const dateProposal=flexible?{startDate:first,endDate:dateAt(first,durationDays-1),durationDays,
  reason:'فترة تجريبية تجمع يومين للزيارة ويومًا للعودة'}:null;
 const modelInput=flexible||!submitted.destination?{...submitted,...dateProposal,destination:zoneFor(submitted.destination)?submitted.destination:'زيورخ',
  planning:{...submitted.planning,zone:submitted.planning.zone??zoneFor(submitted.destination)??'Europe/Zurich'}}:submitted;
 const {startDate,endDate,ownedAppointments,travelerScenario}=modelInput;
 const tripDays=1+(Date.parse(endDate)-Date.parse(startDate))/86400000;
 const claims=journeyClaims(modelInput,{modelInput,ownedAppointments,tripDays},travelerScenario);
 if(cards)illustratedOptions(claims);
 if(flexible)claims.dateProposal=dateProposal;
 if(missingLeg)claims.days.at(-1).legs.pop();
 if(nextDay&&travelerScenario?.dateLineCrossing)exampleReturn(claims,modelInput,arrivalDay);
 return {id:'operator-test',status:'completed',output:[
  {type:'web_search_call',status:'completed',action:{sources:[{url:'https://example.invalid/search'}]}},
  {type:'message',content:[{type:'output_text',text:JSON.stringify(claims),
   annotations:[{type:'url_citation',url:'https://example.invalid/annotation',title:'test',start_index:0,end_index:1}]}]}],
  usage:{input_tokens:100,input_tokens_details:{cached_tokens:0},output_tokens:200,output_tokens_details:{reasoning_tokens:0}}};
}

// Synthetic transport only. Exercise a genuine bundled photograph, two
// unconfirmed stays and an untimed flight without any external lookup.
function illustratedOptions({days,journey}){
 const visit=days[0].visits.find(v=>v.kind==='place');
 visit.title='متحف البرادو';
 visit.place={...place(visit.title),address:'Paseo del Prado s/n, 28014 Madrid'};
 const group=journey.lodging[0];
 group.options=['أ','ب'].map((name,index)=>({id:'stay'+index,name:'فندق تجريبي '+name,area:'وسط المدينة',address:null,
  identity:unknown,location:unknown,pricePerNight:null,priceEvidence:unknown}));
 const flight=(name,durationMinutes)=>({mode:'flight',durationMinutes,
  duration:{basis:'source_reported',citations:[{url:'https://'+name+'.example.invalid/',quote:'مدة تجريبية'}]},
  cost:null,costEvidence:unknown,note:'رحلة تجريبية '+name});
 journey.outbound.segment={...segment('flight','outbound','origin',journey.stops[0].id),
  ...flight('first',270),alternatives:[flight('second',300)]};
}
