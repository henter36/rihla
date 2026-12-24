import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createGeneralRehearsalWebServer as open} from '../server/reference-general-rehearsal-web.mjs';
import {buildGeneralCalibrationPreview} from '../server/reference-general-calibration-input.mjs';
import {reviewGeneralJourneyResponse as review} from '../server/reference-general-journey-review.mjs';

const profile=n=>JSON.parse(readFileSync(new URL('../server/fixtures/general-calibration/CAL-'+n+'.json',import.meta.url))).input;
const snapshot=input=>buildGeneralCalibrationPreview({...input,requestId:randomUUID()},{model:'synthetic-only',runId:randomUUID()});
const unknown={basis:'unknown',citations:[]},place=name=>({name,address:null,identity:unknown,location:unknown});
const visit=(id,title,name,start,durationMinutes,protectedActivityId=null)=>({id,title,place:place(name),kind:protectedActivityId?'protected':'place',
 protectedActivityId,start,durationMinutes,duration:unknown,dateEvidence:unknown,hours:unknown,openingStart:null,openingEnd:null,
 summary:null,price:null,priceEvidence:unknown,availability:'unknown',availabilityEvidence:unknown,note:null});
function day(id,date,city,zone,visits=[]){
 return {id,date,zone,city,start:540,end:1200,startPlace:place('synthetic start'),endPlace:place('synthetic end'),visits,
  legs:[],preliminaryOptions:[],freeTimeNote:null};
}
function stop(id,city,zone,arrivalDate,departureDate){return {id,city,country:null,zone,arrivalDate,departureDate}}
function segment(id,role,fromStopId,toStopId,departAt,arriveAt,durationMinutes){
 return {id,role,fromStopId,toStopId,fromPlace:null,toPlace:null,mode:'flight',departAt,arriveAt,timing:unknown,durationMinutes,
  duration:unknown,cost:null,costEvidence:unknown,alternatives:[],note:null};
}
const wrap=value=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
function result(days,stops,override={}){
 return {schemaVersion:4,result:'plan',question:null,days,journey:{origin:null,returnCity:null,stops,
  outbound:{stopId:stops[0].id,place:null,segment:null},return:{stopId:stops.at(-1).id,place:null,segment:null},
  intercity:[],lodging:[],dayBindings:days.map(d=>({dayId:d.id,stopId:stops.find(s=>s.city===d.city).id,lodgingGroupId:null})),
  pendingTravelDates:[],estimatedTotalCost:null,...override}};
}
test('unknown origin retains all original fixed appointments, unknown boundaries, prices and nights; changed time fails review',()=>{
 const input=profile('10'),s=snapshot(input),city='دبي',zone='Asia/Dubai';
 const days=['18','19','20','21'].map((n,i)=>day('d'+i,'2027-03-'+n,city,zone,
  input.fixedAppointments.filter(a=>a.date==='2027-03-'+n).map((a,j)=>visit('fixed'+i,a.title,a.place,a.start,a.duration,'user-fixed-'+i))));
 const v=result(days,[stop('dubai',city,zone,'2027-03-18','2027-03-21')]);
 const first=review(s,wrap(v));
 assert.equal(first.status,'conditional');assert.deepEqual(first.claims,v);assert.equal(first.canSave,false);
 assert.equal(first.claims.journey.estimatedTotalCost,null);
 const changed=structuredClone(v);changed.days[1].visits[0].start++;
 assert.equal(review(s,wrap(changed)).status,'review_needed');
 assert.ok(review(s,wrap(changed)).issues.some(x=>x.code==='PROTECTED_CONFLICT'));
 changed.days[1].visits[0].start--;
 changed.journey.origin={city:'الرياض',country:'السعودية',zone:'Asia/Riyadh'};
 assert.ok(review(s,wrap(changed)).issues.some(x=>x.code==='GENERAL_ORIGIN_CONTEXT_CONFLICT'));
});
test('CAL18 explicit time reversal across date line is chronological in UTC; no extra night or fixed travel time is generated',()=>{
 const s=snapshot(profile('18')),city='هونولولو',zone='Pacific/Honolulu';
 const days=['08','09','10','11','12','13'].map((n,i)=>day('d'+i,'2027-04-'+n,city,zone));
 days[0].visits.push(visit('v0','synthetic visit','synthetic place',600,30));
 const stops=[stop('hnl',city,zone,'2027-04-08','2027-04-13')];
 const v=result(days,stops,{origin:{city:'طوكيو',country:'اليابان',zone:'Asia/Tokyo'},
  returnCity:{city:'طوكيو',country:'اليابان',zone:'Asia/Tokyo'},
  outbound:{stopId:'hnl',place:null,segment:segment('go','outbound','origin','hnl','2027-04-08T19:00:00+09:00','2027-04-08T07:00:00-10:00',420)},
  return:{stopId:'hnl',place:null,segment:segment('back','return','hnl','return_city','2027-04-13T12:00:00-10:00','2027-04-14T16:00:00+09:00',540)},
  pendingTravelDates:['2027-04-14']});
 const a=review(s,wrap(v));
 assert.equal(a.status,'conditional');assert.deepEqual(a.claims,v);
 const bad=structuredClone(v);bad.journey.outbound.segment.arriveAt='2027-04-08T01:00:00-10:00';
 assert.ok(review(s,wrap(bad)).issues.some(x=>x.code==='GENERAL_SEGMENT_TIME_CONFLICT'));
 const badOffset=structuredClone(v);badOffset.journey.outbound.segment.arriveAt='2027-04-08T08:00:00-09:00';
 assert.ok(review(s,wrap(badOffset)).issues.some(x=>x.code==='GENERAL_SEGMENT_OFFSET_CONFLICT'));
 const collision=structuredClone(v);collision.days[0].start=300;collision.days[0].visits[0].start=360;
 assert.ok(review(s,wrap(collision)).issues.some(x=>x.code==='GENERAL_VISIT_TRANSPORT_CONFLICT'));
 const unknownTimes=structuredClone(v);unknownTimes.journey.return.segment.arriveAt=null;
 const b=review(s,wrap(unknownTimes));assert.equal(b.claims.journey.return.segment.arriveAt,null);
 assert.ok(b.pending.some(x=>x.code==='GENERAL_SEGMENT_TIMING_UNRESOLVED'));
});

test('V4 raw model output is preserved and its review is independently exposed in authenticated HTTP recovery',async t=>{
 const input=profile('17'),s=snapshot(input),city='سنغافورة',zone='Asia/Singapore';
 const days=['22','23','24','25'].map((n,i)=>day('d'+i,'2027-04-'+n,city,zone,
  [visit('v'+i,'زيارة اصطناعية '+i,'موقع اصطناعي',600,30)]));
 const v=result(days,[stop('sg',city,zone,'2027-04-22','2027-04-25')]);
 const raw=wrap(v),directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-v4-review-')));
 const options={directory,testOnly:true,model:'synthetic-only',owners:['review-owner'],syntheticResponses:{[s.requestFingerprint]:raw}};
 let host=open(options);t.after(async()=>{await host.close();rmSync(directory,{recursive:true,force:true})});
 let base=await host.listen();
 async function call(path,body){
  const resp=await fetch(base+path,{method:body===undefined&&path!=='/rehearsal/sessions'?'GET':'POST',
   headers:{Authorization:'Bearer '+host.accounts[0].token,'Content-Type':'application/json'},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.ok(resp.ok);return resp.json();
 }
 const session=await call('/rehearsal/sessions'),form={...input,requestId:session.requestId};
 const p=await call('/rehearsal/preview',{input:form}),locked=await call('/rehearsal/finalize',{input:form,binding:p.binding});
 const command={requestId:session.requestId,binding:locked.binding},done=await call('/rehearsal/run',command);
 assert.deepEqual(done.result.response,raw);assert.equal(done.review.status,'conditional');assert.equal(done.review.canSave,false);
 assert.equal(done.review.issues.length,0);assert.ok(done.review.pending.some(x=>x.code==='GENERAL_BOUNDARY_UNRESOLVED'));
 await host.close();host=open({...options,reopen:true,syntheticResponses:{}});base=await host.listen();
 assert.deepEqual(await call('/rehearsal/sessions/'+session.requestId),done);
 assert.deepEqual(await call('/rehearsal/run',command),done);
});

// Test-only, explicit synthetic fixtures are not a runtime planner. They
// exercise the claim schema and invariants for the unchanged acceptance
// forms, not researched geography, travel times, prices or event availability.
const syntheticCities={
 '09':['جدة'],'10':['دبي'],'11':['روما','فلورنسا','البندقية'],'12':['زيورخ','إنترلاكن','لوسيرن'],
 '13':['لندن'],'14':['القاهرة','الأقصر'],'15':['نيويورك'],'16':['سيول','بوسان'],
 '17':['سنغافورة'],'18':['هونولولو'],free:['مسقط','صور']
};
function dateAt(start,offset){return new Date(Date.parse(start)+offset*86400000).toISOString().slice(0,10)}
function syntheticClaim(input,cities){
 const zone=input.planning?.zone,daysCount=(Date.parse(input.endDate)-Date.parse(input.startDate))/86400000+1;
 const days=[],stops=[],groups=[],segments=[];
 let cursor=0;
 for(const [i,city] of cities.entries()){
  const remaining=cities.length-i,count=Math.ceil((daysCount-cursor)/remaining),id='s'+i;
  const start=dateAt(input.startDate,cursor),end=dateAt(input.startDate,cursor+count-1);
  stops.push(stop(id,city,zone,start,end));
  if(i>0)segments.push({...segment('move'+i,'intercity','s'+(i-1),id,null,null,null),mode:null});
  const nights=[];
  for(let j=0;j<count;j++,cursor++){
   const date=dateAt(input.startDate,cursor),fixed=(input.fixedAppointments??[]).flatMap((a,k)=>
    a.date===date?[visit('fixed'+k,a.title,a.place,a.start,a.duration,'user-fixed-'+(k+1))]:[]);
   const late=input.travelerScenario?.arrival&&cursor===0&&input.travelerScenario.arrival.earliest.slice(11,13)==='22';
   const d=day('d'+cursor,date,city,zone,late?[]:fixed.length?fixed:[visit('v'+cursor,'زيارة اصطناعية '+cursor,'موقع اصطناعي',600,30)]);
   if(late){d.start=1320;d.end=1380}
   days.push(d);
   if(j<count-1)nights.push(date);
  }
  if(nights.length)groups.push({id:'g'+i,stopId:id,nights,chosenOptionId:null,options:[]});
 }
 const origin=input.origin===undefined?null:{city:input.origin,country:input.originCountry??null,zone:null};
 const back=input.travelerScenario?.returnCity===undefined?null:{city:input.travelerScenario.returnCity,country:null,zone:null};
 return result(days,stops,{origin,returnCity:back,intercity:segments,lodging:groups,
  dayBindings:days.map(d=>{
   const s=stops.find(item=>item.city===d.city);
   return {dayId:d.id,stopId:s.id,lodgingGroupId:groups.find(g=>g.stopId===s.id&&g.nights.includes(d.date))?.id??null};
  })});
}
test('all ten original inputs and independent free request carry a structured conditional V4 response across HTTP, including restart',async t=>{
 const free={destination:'مسقط وصور',origin:'المنامة',startDate:'2027-05-01',endDate:'2027-05-04',travelers:{adults:2,children:0},
  planning:{zone:'Asia/Muscat'},travelerScenario:{returnCity:'دبي',preferences:'اختبار مستقل'}};
 const cases=Object.entries(syntheticCities).map(([key,cities])=>{
  const input=key==='free'?free:profile(key),s=snapshot(input),value=syntheticClaim(input,cities);
  return {key,input,s,raw:wrap(value),value};
 });
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-general-plans-')));
 const syntheticResponses=Object.fromEntries(cases.map(c=>[c.s.requestFingerprint,c.raw]));
 const options={directory,testOnly:true,model:'synthetic-only',owners:['review-owner'],syntheticResponses};
 let host=open(options);t.after(async()=>{await host.close();rmSync(directory,{recursive:true,force:true})});
 let base=await host.listen();
 async function call(path,method='GET',body){
  const resp=await fetch(base+path,{method,headers:{Authorization:'Bearer '+host.accounts[0].token,'Content-Type':'application/json'},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.ok(resp.ok);return resp.json();
 }
 const recovered=[];
 for(const {key,input,s,raw,value} of cases){
  const checked=review(s,raw);
  assert.equal(checked.status,'conditional',key+': '+JSON.stringify(checked.issues));
  assert.deepEqual(checked.claims,value);
  assert.equal(checked.claims.journey.outbound.segment,null);
  assert.equal(checked.claims.journey.return.segment,null);
  assert.equal(checked.claims.journey.estimatedTotalCost,null);
  const session=await call('/rehearsal/sessions','POST'),form={...input,requestId:session.requestId};
  const p=await call('/rehearsal/preview','POST',{input:form});
  const locked=await call('/rehearsal/finalize','POST',{input:form,binding:p.binding});
  const command={requestId:session.requestId,binding:locked.binding};
  const done=await call('/rehearsal/run','POST',command);
  assert.equal(done.review.status,'conditional');
  assert.deepEqual(done.result.response,raw);
  assert.equal(done.networkExecuted,false);assert.equal(done.dispatchApproved,false);
  recovered.push({command,done});
 }
 assert.equal(new Set(recovered.map(x=>x.done.receipt.receiptId)).size,11);
 await host.close();host=open({...options,reopen:true,syntheticResponses:{}});base=await host.listen();
 for(const {command,done} of recovered){
  assert.deepEqual(await call('/rehearsal/sessions/'+command.requestId),done);
  assert.deepEqual(await call('/rehearsal/run','POST',command),done);
 }
});

test('unknown return city is never invented; missing lodging and selection are pending, not mandatory booking',()=>{
 const s=snapshot(profile('17')),city='سنغافورة',zone='Asia/Singapore';
 const days=['22','23','24','25'].map((n,i)=>day('d'+i,'2027-04-'+n,city,zone));
 const v=result(days,[stop('sg',city,zone,'2027-04-22','2027-04-25')],{
  lodging:[{id:'g',stopId:'sg',nights:['2027-04-22'],chosenOptionId:null,options:[]}]
 });
 v.journey.dayBindings[0].lodgingGroupId='g';
 const valid=review(s,wrap(v));
 assert.equal(valid.status,'conditional');
 assert.ok(valid.pending.some(x=>x.code==='GENERAL_LODGING_NIGHT_UNKNOWN'));
 assert.ok(valid.pending.some(x=>x.code==='GENERAL_LODGING_SELECTION_UNKNOWN'));
 v.journey.returnCity={city:'الرياض',country:null,zone:null};
 assert.ok(review(s,wrap(v)).issues.some(x=>x.code==='GENERAL_RETURN_CONTEXT_CONFLICT'));
});

const localLeg=(id,fromId,toId,durationMinutes=15)=>({id,fromId,toId,mode:'walk',departAt:null,arriveAt:null,
 durationMinutes,duration:unknown,note:null});
test('literal and qualified boundary aliases validate without changing the raw claim or weakening conflicts',()=>{
 const s=snapshot(profile('17')),city='سنغافورة',zone='Asia/Singapore';
 const days=['22','23','24','25'].map((n,i)=>day('d'+i,'2027-04-'+n,city,zone));
 const d=days[0];d.visits=[visit('v','synthetic','place',600,30)];
 d.legs=[localLeg('l1','start','v'),localLeg('l2','v','end')];
 const v=result(days,[stop('sg',city,zone,'2027-04-22','2027-04-25')]);
 for(const format of [['start','end'],['d0-start','d0-end']]){
  [d.legs[0].fromId,d.legs[1].toId]=format;
  const checked=review(s,wrap(v));
  assert.equal(checked.status,'conditional',JSON.stringify(checked.issues));
  assert.deepEqual(checked.claims,v);
 }
 d.legs[0].durationMinutes=999;
 assert.ok(review(s,wrap(v)).issues.some(x=>x.code==='LEG_WINDOW_CONFLICT'));
});

// Replay the previously proven V3 vocabulary on synthetic, equivalent V4
// claims. No CAL09–18 input file is modified; no historical result is rewritten.
import {calibrationCase,calibrationRunIds} from '../server/reference-whole-calibration-cases.mjs';
import {calibrationTestClaims} from './helpers/traveler-calibration-cases.mjs';
import {stationReferenceExcursion,checkoutStartReturn} from './helpers/cal07-excursion.mjs';
import {referenceGeneralTaskDefinition} from '../server/reference-general-task-definition.mjs';
function v4Replay(raw,run){
 const {input,scenario}=calibrationCase(run),{consent,...form}=input;
 const s=snapshot({...form,travelerScenario:{...scenario,returnCity:input.origin}});
 const {origin,travelSegments,dayBindings,...journey}=raw.journey;
 const [out,...rest]=travelSegments,back=rest.pop();
 const returnDay=dayBindings.find(b=>b.stopId==='origin');
 const days=raw.days;
 return {s,v:{...raw,schemaVersion:4,days,journey:{...journey,origin,returnCity:origin,
  outbound:{stopId:out.toStopId,place:null,segment:out},return:{stopId:back.fromStopId,place:null,segment:{...back,toStopId:'return_city'}},
  intercity:rest,dayBindings:dayBindings.map(b=>b===returnDay?{...b,stopId:'return_city'}:b),pendingTravelDates:[],estimatedTotalCost:null}}};
}
test('V4 reuses prior hotel anchor, checkout, airport and excursion proofs without losing transfers',()=>{
 const [mad,cpt,par,tyo,ist]=calibrationRunIds;
 const forms=[];
 const cape=calibrationTestClaims(cpt),hotel=cape.journey.lodging[0].chosenOptionId,first=cape.days[0],original=first.legs[0];
 first.legs.splice(0,1,{...original,id:'hotel-in',toId:hotel,departAt:null,arriveAt:null,durationMinutes:5},
  {...original,id:'hotel-out',fromId:hotel,departAt:null,arriveAt:null,durationMinutes:5});
 forms.push([cape,cpt]);
 const madrid=calibrationTestClaims(mad),group=madrid.journey.lodging[0],d=madrid.days[1];
 const chosen=group.options.find(o=>o.id===group.chosenOptionId);
 assert.equal(d.startPlace.name,chosen.name);assert.equal(d.endPlace.name,chosen.name);
 d.legs[0].fromId=chosen.id;d.legs.at(-1).toId=chosen.id;
 forms.push([madrid,mad]);
 const paris=calibrationTestClaims(par);paris.journey.dayBindings.at(-1).lodgingGroupId=paris.journey.lodging[0].id;
 Object.assign(paris.days.at(-1).legs.at(-1),{durationMinutes:90,departAt:null,arriveAt:null});
 forms.push([paris,par]);
 forms.push([stationReferenceExcursion().raw,tyo],[checkoutStartReturn().raw,tyo]);
 const istanbul=calibrationTestClaims(ist);
 for(const day of istanbul.days)for(const leg of day.legs)for(const side of ['start','end']){
  if(leg.fromId===day.id+':'+side)leg.fromId=day.id+'-'+side;
  if(leg.toId===day.id+':'+side)leg.toId=day.id+'-'+side;
 }
 forms.push([istanbul,ist]);
 for(const [raw,run] of forms){
  const {s,v}=v4Replay(raw,run),checked=review(s,wrap(v));
  assert.equal(checked.status,'conditional',run+': '+JSON.stringify(checked.issues));
  assert.deepEqual(checked.claims,v);
  const invalid=structuredClone(v);invalid.days[0].legs[0].durationMinutes=9999;
  assert.equal(review(s,wrap(invalid)).status,'review_needed',run);
 }
});
test('previously pinned V4 task fingerprint remains readable after prompt improvement, unknown identity fails closed',()=>{
 const {s,v}=v4Replay(calibrationTestClaims(calibrationRunIds.at(-1)),calibrationRunIds.at(-1));
 const legacy=referenceGeneralTaskDefinition({legacyInstructions:true});
 const historical={...s,taskIdentity:{...s.taskIdentity,fingerprint:legacy.fingerprint}};
 assert.notEqual(legacy.fingerprint,s.taskIdentity.fingerprint);
 assert.equal(review(historical,wrap(v)).status,'conditional');
 assert.throws(()=>review({...historical,taskIdentity:{...historical.taskIdentity,fingerprint:'0'.repeat(64)}},wrap(v)),{code:'REFERENCE_DEFINITION_MISMATCH'});
});
