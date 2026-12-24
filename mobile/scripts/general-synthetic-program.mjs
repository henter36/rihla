// Local rehearsal only. The model contract, projection and save/edit validators
// are real. The contents of the response are deliberately synthetic.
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
  const prev=day.visits[i-1],start=prev?prev.start+prev.durationMinutes:day.start;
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
   kind:'place',protectedActivityId:null,start,durationMinutes:45});
  break;
 }
 return visits.sort((a,b)=>a.start-b.start);
}
function buildDay(template,stop,context,scenario,i,hotel,out,back){
 const date=dateAt(stop.arrivalDate,i),first=i===0,last=date===stop.departureDate;
 let {start,end}=context.modelInput.planning.visitWindow;
 if(scenario?.arrival?.earliest.startsWith(date))start=Math.max(start,minutes(scenario.arrival.earliest)+15);
 if(scenario?.departure?.latest.startsWith(date))end=Math.min(end,minutes(scenario.departure.latest)-15);
 if(start>=end)return null;
 const day={...template,id:'day'+i,date,city:stop.city,zone:stop.zone,start,end,
  startPlace:first?out.toPlace:hotel,endPlace:last?back.fromPlace:hotel,preliminaryOptions:[],freeTimeNote:null};
 day.visits=visitsFor(template.visits[0],day,context.ownedAppointments);
 day.legs=makeLegs(template.legs[0],day);
 return day;
}
function journeyClaims(input,context,scenario){
 const raw=rawPlan(),j=raw.journey,template=raw.days[1];
 const zone=input.planning.zone||zoneFor(input.destination);
 const originZone=zoneFor(input.origin);
 if(!zone)throw new Error('TIME_ZONE_UNRESOLVED');
 j.origin=input.origin?{city:input.origin,country:input.originCountry??null,zone:originZone}:null;
 const stop={id:'destination',city:input.destination,country:null,zone,arrivalDate:input.startDate,departureDate:input.endDate};
 j.stops=[stop];

 const end=place('نقطة الوصول غير محددة');
 const out={toPlace:end},back={fromPlace:end};
 const hotel=place(input.planning.basePlace??'مبيت مقترح غير مؤكد');
 const nights=Array.from({length:context.tripDays-1},(_,i)=>dateAt(input.startDate,i));
 const group=j.lodging[0],option=group.options[0];
 Object.assign(option,{name:hotel.name,area:null,address:null,pricePerNight:null,priceEvidence:unknown});
 Object.assign(group,{stopId:stop.id,nights,options:[option],chosenOptionId:option.id});
 j.lodging=nights.length?[group]:[];
 const sequence=Array.from({length:context.tripDays},(_,i)=>buildDay(template,stop,context,scenario,i,hotel,out,back));
 const pendingTravelDates=sequence.flatMap((day,i)=>day?[]:[dateAt(input.startDate,i)]);
 const days=sequence.filter(day=>day!==null);
 const dayBindings=days.map(day=>({dayId:day.id,stopId:stop.id,lodgingGroupId:nights.includes(day.date)?group.id:null}));
 const returnCity=scenario?.returnCity?{city:scenario.returnCity,country:null,zone:zoneFor(scenario.returnCity)}:null;
 const outbound={stopId:stop.id,place:end,segment:null};
 const inbound={stopId:stop.id,place:end,segment:null};
 return {schemaVersion:4,result:'plan',question:null,days,journey:{origin:j.origin,returnCity,stops:[stop],
  outbound,return:inbound,intercity:[],lodging:j.lodging,dayBindings,pendingTravelDates,estimatedTotalCost:null}};
}
export function syntheticProgram(input){
 const {travelerScenario,...submitted}=input;
 const context=referenceWholeInput(submitted,{rehearsal:true});
 const claims=journeyClaims(submitted,context,travelerScenario);
 return {claims,context:{input,ownedAppointments:context.ownedAppointments}};
}
