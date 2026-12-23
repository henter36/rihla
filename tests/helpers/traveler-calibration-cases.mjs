// Free, disposable host for the five new cases. The injected transport
// validates the actual request body; it never falls through to a provider.
import {mkdtempSync,realpathSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {createWholeReferenceOperatorServer,syntheticPlan} from '../../server/reference-whole-device-fixture.mjs';
import {referenceWholeInput} from '../../server/reference-whole-input.mjs';
import {calibrationCase} from '../../server/reference-whole-calibration-cases.mjs';
import {REHEARSAL,calibrationStorage} from '../../server/reference-whole-pilot-selection.mjs';
import {wholePilotPreflight} from '../../server/reference-whole-pilot-runner.mjs';
import {openUsageLedger} from '../../server/provider-usage.mjs';
import {applyExcursion} from './traveler-calibration.mjs';

const clone=structuredClone;
const dateAt=(start,i)=>new Date(Date.parse(start)+i*86400000).toISOString().slice(0,10);
const time=(date,minute,offset)=>date+'T'+String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0')+':00'+offset;
const minutes=(a,b)=>(Date.parse(b)-Date.parse(a))/60000;
const unknown={basis:'unknown',citations:[]};
const place=name=>({name,address:null,identity:clone(unknown),location:clone(unknown)});
const configurations={
 '05':{city:'Cape Town',country:'جنوب أفريقيا',offset:'+02:00',arrive:720,depart:1080},
 '06':{city:'Paris',country:'فرنسا',offset:'+01:00',arrive:780,depart:1020},
 '07':{city:'Tokyo',country:'اليابان',offset:'+09:00',arrive:1020,depart:1410,overnight:true},
 '08':{city:'Istanbul',country:'تركيا',offset:'+03:00',arrive:720,depart:1080}
};
function madrid(input){
 const [appointment]=referenceWholeInput(input).ownedAppointments;
 const claims=syntheticPlan(appointment);
 claims.days[1].visits[1].place.name=appointment.place;
 applyExcursion(claims);
 return JSON.parse(JSON.stringify(claims).replaceAll('2026-12-','2027-01-'));
}
function segmentTimes(segment,departAt,arriveAt){
 Object.assign(segment,{departAt,arriveAt,durationMinutes:minutes(departAt,arriveAt)});
}
function visit(template,id,start,fixed){
 return {...clone(template),id,start,title:fixed?.title??'زيارة اصطناعية '+id,
  place:place(fixed?.place??'مكان اصطناعي '+id),durationMinutes:fixed?.durationMinutes??60,
  kind:fixed?'protected':'place',protectedActivityId:fixed?.id??null};
}
function legs(template,day,offset){
 const visits=day.visits,ids=[day.id+':start',...visits.map(v=>v.id),day.id+':end'];
 return ids.slice(1).map((toId,i)=>{
  const depart=i===0?day.start:visits[i-1].start+visits[i-1].durationMinutes;
  return {...clone(template),id:day.id+'-l'+(i+1),fromId:ids[i],toId,
   mode:'walk',departAt:time(day.date,depart,offset),arriveAt:time(day.date,depart+15,offset),durationMinutes:15};
 });
}
function singleDay({template,i,date,config,input,hotel,arrival,departure,first,last,appointment}){
 const id='d'+(i+1),start=first?config.arrive+30:540,end=last?config.depart-30:Math.max(1080,start+150);
 const day={...clone(template),id,date,city:config.city,zone:input.planning.zone,start,end,
  startPlace:first?arrival:hotel,endPlace:last?departure:hotel,visits:[],legs:[]};
 day.visits.push(visit(template.visits[0],id+'-v1',first?start+15:600));
 if(appointment?.date===date)day.visits.push(visit(template.visits[0],id+'-fixed',appointment.start,appointment));
 day.legs=legs(template.legs[0],day,config.offset);
 return day;
}
function addTokyoExcursion(claims,template){
 const j=claims.journey,base=j.stops[0],day=claims.days[2];
 const away={id:'day-trip',city:'Yokohama',country:base.country,zone:base.zone,arrivalDate:day.date,departureDate:day.date};
 j.stops.push(away);
 day.city=away.city;day.startPlace=place('محطة خارج طوكيو — اصطناعية');day.endPlace=clone(day.startPlace);
 j.dayBindings[2].stopId=away.id;
 const train={...clone(template),id:'day-trip-out',role:'intercity',fromStopId:base.id,toStopId:away.id,mode:'rail',
  fromPlace:place('محطة طوكيو — اصطناعية'),toPlace:clone(day.startPlace),departAt:null,arriveAt:null,durationMinutes:null,
  timing:clone(unknown),duration:clone(unknown),cost:null,costEvidence:clone(unknown),alternatives:[]};
 const back={...clone(train),id:'day-trip-back',fromStopId:away.id,toStopId:base.id,fromPlace:clone(train.toPlace),toPlace:clone(train.fromPlace)};
 j.travelSegments.splice(1,0,train,back);
}
function singleCity(row){
 const {input,number}=row,config=configurations[number],claims=syntheticPlan(),j=claims.journey;
 const template=claims.days[1],days=referenceWholeInput(input).tripDays,destinationDays=days-(config.overnight?1:0);
 const [appointment]=referenceWholeInput(input).ownedAppointments;
 const departDate=dateAt(input.startDate,destinationDays-1),hotel=place(input.planning.basePlace??'مبيت اصطناعي '+row.number);
 const [out,trainTemplate,back]=j.travelSegments;
 const stop={id:'destination',city:config.city,country:config.country,zone:input.planning.zone,arrivalDate:input.startDate,departureDate:departDate};
 j.stops=[stop];
 out.toStopId=stop.id;back.fromStopId=stop.id;
 segmentTimes(out,time(input.startDate,60,'+03:00'),time(input.startDate,config.arrive,config.offset));
 segmentTimes(back,time(departDate,config.depart,config.offset),time(input.endDate,config.overnight?330:1380,'+03:00'));
 // Istanbul: the missing provider price and main times stay conditional.
 if(number==='08'){
  for(const segment of [out,back])Object.assign(segment,{departAt:null,arriveAt:null,durationMinutes:null,timing:clone(unknown),duration:clone(unknown)});
 }
 j.travelSegments=[out,back];
 const group=j.lodging[0];
 Object.assign(group,{stopId:stop.id,nights:Array.from({length:destinationDays-1},(_,i)=>dateAt(input.startDate,i))});
 group.options[0].name=hotel.name;
 group.options[1].name='بديل مبيت اصطناعي';
 j.lodging=[group];
 claims.days=Array.from({length:destinationDays},(_,i)=>singleDay({template,i,date:dateAt(input.startDate,i),config,input,hotel,
  arrival:out.toPlace,departure:back.fromPlace,first:i===0,last:i===destinationDays-1,appointment}));
 j.dayBindings=claims.days.map((day,i)=>({dayId:day.id,stopId:stop.id,lodgingGroupId:i===destinationDays-1?null:group.id}));
 if(config.overnight){
  const id='d'+days;
  claims.days.push({...clone(template),id,date:input.endDate,city:j.origin.city,zone:j.origin.zone,start:360,end:480,
   startPlace:back.toPlace,endPlace:back.toPlace,visits:[],legs:[]});
  j.dayBindings.push({dayId:id,stopId:'origin',lodgingGroupId:null});
  addTokyoExcursion(claims,trainTemplate);
 }
 return claims;
}
export function calibrationTestClaims(runId){
 const row=calibrationCase(runId);
 if(!row)throw new Error('Unknown calibration case');
 return row.number==='04'?madrid(row.input):singleCity(row);
}

// Synthetic CAL-04 shape only. Exercise the real normalizer and validation
// via the injected transport, including the raw "start" hotel endpoint.
function conditionalMadrid(claims){
 const [arrival,,excursion,departure]=claims.days;
 Object.assign(arrival.legs[0],{fromId:'start',mode:'taxi'});
 arrival.legs[1].mode='walk';
 for(const segment of claims.journey.travelSegments){
  Object.assign(segment,{departAt:null,arriveAt:null,durationMinutes:null,timing:clone(unknown),duration:clone(unknown)});
 }
 excursion.endPlace=clone(excursion.startPlace);
 excursion.visits[0].durationMinutes=60;
 excursion.visits.push(visit(excursion.visits[0],'d3-v2',870));
 excursion.legs=legs(excursion.legs[0],excursion,'+01:00');
 departure.startPlace=clone(arrival.endPlace);
 departure.visits=[];
 departure.legs=[{...departure.legs[0],toId:departure.id+':end',mode:'taxi',
  durationMinutes:35,departAt:null,arriveAt:null,note:'تحقق من موعد الرحلة قبل مغادرة الفندق'}];
}

function moveTravelTimes(claims,number){
 const out=claims.journey.travelSegments[0],back=claims.journey.travelSegments.at(-1);
 if(number==='05')segmentTimes(out,out.departAt,'2027-02-15T12:05:00+02:00');
 if(number==='06'){
  segmentTimes(out,out.departAt,'2027-02-02T11:55:00+01:00');
  segmentTimes(back,'2027-02-06T18:05:00+01:00',back.arriveAt);
 }
 if(number==='07')segmentTimes(back,'2027-03-24T23:20:00+09:00',back.arriveAt);
}
export function createCalibrationCaseTest(runId,{outcome='success',beforeReply}={}){
 const row=calibrationCase(runId),storage=calibrationStorage(runId);
 if(!row||!['success','timeout','conflict','travel-time','conditional'].includes(outcome)||(outcome==='conditional'&&row.number!=='04'))throw new Error('Unknown calibration scenario');
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-cal'+row.number+'-')));
 let calls=0,ledger,server;
 const transport=async(url,options)=>{
  assert.equal(++calls,1);assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(options.method,'POST');
  assert.deepEqual(JSON.parse(options.body),wholePilotPreflight(env).plan.requestBody);
  if(outcome==='timeout'){
   await new Promise(resolve=>setTimeout(resolve,25));
   options.signal.throwIfAborted();
  }
  await beforeReply?.();
  const claims=calibrationTestClaims(runId);
  if(outcome==='conditional')conditionalMadrid(claims);
  if(outcome==='travel-time')moveTravelTimes(claims,row.number);
  if(outcome==='conflict')claims.days[0].visits[0].start=0;
  return {ok:true,json:async()=>({status:'completed',model:'gpt-6.2-sol',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(claims)}]}]})};
 };
 transport.simulateTimeout=outcome==='timeout';
 const env={[REHEARSAL]:transport,RIHLA_WHOLE_PILOT_RUN:runId,RIHLA_CALIBRATION_WEB:runId,
  RIHLA_REFERENCE_PILOT:'1',RIHLA_REFERENCE_PILOT_DURABLE_TRIPS:'1',RIHLA_PLAN_MODEL:'gpt-6.2-sol',
  OPENAI_API_KEY:'synthetic-only',RIHLA_OPENAI_DAILY_LIMIT:'1',RIHLA_REFERENCE_PILOT_DIR:directory,
  RIHLA_USAGE_DB:join(directory,storage.usageName)};
 const receiptPath=join(directory,runId+'.test.json');
 function cleanup(){try{ledger?.close()}finally{rmSync(directory,{recursive:true,force:true})}}
 try{
  const {requestFingerprint,plan}=wholePilotPreflight(env),approvedAt=Date.now();
  writeFileSync(receiptPath,JSON.stringify({version:1,scope:storage.testScope,runId,requestId:row.requestId,
   model:plan.model,requestFingerprint,timeoutMs:plan.settings.timeoutMs,attempts:1,usageDatabase:env.RIHLA_USAGE_DB,
   approvedAt,expiresAt:approvedAt+1800000,decisionRef:'test'}),{flag:'wx',mode:0o600});
  ledger=openUsageLedger(env.RIHLA_USAGE_DB);
  const launch=()=>createWholeReferenceOperatorServer({env,ledger,fetcher:transport});
  server=launch();
  return {...server,input:row.input,env,receiptPath,directory,generationCalls:()=>calls,
   async restart({expired=false}={}){
    await server.close();
    if(expired){
     const receipt=JSON.parse(readFileSync(receiptPath,'utf8')),expiresAt=Date.now()-1;
     writeFileSync(receiptPath,JSON.stringify({...receipt,approvedAt:expiresAt-1000,expiresAt}));
    }
    server=launch();
    return {base:await server.listen(),owner:server.accounts[0]};
   },
   async close(){try{await server.close()}finally{cleanup()}}};
 }catch(error){cleanup();throw error}
}
