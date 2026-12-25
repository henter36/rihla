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
const snapshot=input=>buildGeneralCalibrationPreview({...input,requestId:randomUUID()},{model:'synthetic-only',runId:randomUUID(),createdAt:Date.parse('2026-12-25T00:00:00Z')});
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
 const refused=await fetch(base+'/rehearsal/trips',{method:'POST',headers:{Authorization:'Bearer '+host.accounts[0].token,'Content-Type':'application/json'},body:JSON.stringify(command)});
 assert.equal(refused.status,409);assert.deepEqual(await call('/rehearsal/trips'),[]);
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
function syntheticDay(input,cursor,city,zone){
 const date=dateAt(input.startDate,cursor),fixed=(input.fixedAppointments??[]).flatMap((a,k)=>
  a.date===date?[visit('fixed'+k,a.title,a.place,a.start,a.duration,'user-fixed-'+(k+1))]:[]);
 const late=input.travelerScenario?.arrival&&cursor===0&&input.travelerScenario.arrival.earliest.slice(11,13)==='22';
 let visits=[];
 if(!late)visits=fixed.length?fixed:[visit('v'+cursor,'زيارة اصطناعية '+cursor,'موقع اصطناعي',600,30)];
 const d=day('d'+cursor,date,city,zone,visits);
 if(late){d.start=1320;d.end=1380}
 return d;
}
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
   const d=syntheticDay(input,cursor,city,zone);
   days.push(d);
   if(j<count-1)nights.push(d.date);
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
 const explicitlyNamed=snapshot({...profile('17'),travelerScenario:{preferences:'سأعود إلى الرياض، مدينة الانطلاق غير معروفة'}});
 assert.equal(review(explicitlyNamed,wrap(v)).status,'conditional');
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

import {openOwnedStore} from '../server/owned-store.mjs';
async function nativeRehearsalCall(base,host,path,body,expected=200,owner=0){
 const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+host.accounts[owner].token,'Content-Type':'application/json'},
  ...(body===undefined?{}:{body:JSON.stringify(body)})});
 const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));return result;
}
test('native owned trip HTTP: ten unchanged forms and independent free request save, reopen and edit, with fixed visits and raw ledger intact',async t=>{
 const free={destination:'مسقط وصور',origin:'المنامة',startDate:'2027-05-01',endDate:'2027-05-04',travelers:{adults:2,children:0},
  planning:{zone:'Asia/Muscat'},travelerScenario:{returnCity:'دبي',preferences:'اختبار مستقل'},
  fixedAppointments:[{date:'2027-05-02',title:'موعد مستقل',place:'موقع غير محدد',start:900,duration:60}]};
 const cases=Object.entries(syntheticCities).map(([key,cities])=>{
  const input=key==='free'?free:profile(key),s=snapshot(input);
  const v=syntheticClaim(input,cities);
  if(key==='18'){
   v.journey.stops[0].departureDate='2027-04-13';
   const last=v.days.pop();v.journey.dayBindings.pop();v.journey.pendingTravelDates.push(last.date);
   v.journey.lodging[0].nights.pop();
   v.journey.dayBindings.at(-1).lodgingGroupId=null;
   v.journey.origin.zone='Asia/Tokyo';
   v.journey.returnCity=structuredClone(v.journey.origin);
   v.journey.outbound.segment=segment('go','outbound','origin','s0','2027-04-08T19:00:00+09:00','2027-04-08T07:00:00-10:00',420);
   v.journey.return.segment=segment('back','return','s0','return_city','2027-04-13T12:00:00-10:00','2027-04-14T16:00:00+09:00',540);
  }
  for(const d of v.days){
   if(d.visits.length){
    const ids=[d.id+':start',...d.visits.map(v=>v.id),d.id+':end'];
    d.legs=ids.slice(1).map((id,i)=>localLeg(d.id+'-l'+i,ids[i],id));
   }
  }
  const checked=review(s,wrap(v));
  assert.equal(checked.canSave,true,key+': '+JSON.stringify(checked.issues));
  return {key,input,s,v,raw:wrap(v)};
 });
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-native-v4-')));
 const options={directory,testOnly:true,model:'synthetic-only',owners:['trip-owner','other-owner'],
  syntheticResponses:Object.fromEntries(cases.map(c=>[c.s.requestFingerprint,c.raw]))};
 let host=open(options);t.after(async()=>{await host.close();rmSync(directory,{recursive:true,force:true})});
 let base=await host.listen();
 const call=(...args)=>nativeRehearsalCall(base,host,...args);
 const saved=[];
 for(const c of cases){
  const {requestId}=await call('/rehearsal/sessions',{},201),input={...c.input,requestId};
  const p=await call('/rehearsal/preview',{input}),f=await call('/rehearsal/finalize',{input,binding:p.binding});
  const command={requestId,binding:f.binding};
  const done=await call('/rehearsal/run',command);
  assert.equal(done.review.canSave,true);assert.equal(done.networkExecuted,false);assert.deepEqual(done.result.response,c.raw);
  const [a,b]=await Promise.all([call('/rehearsal/trips',command),call('/rehearsal/trips',command)]);
  assert.deepEqual(a,b);assert.equal(a.trip.revision,2);
  const path='/rehearsal/trips/'+a.trip.id,trip=await call(path);
  assert.deepEqual(trip.plan,c.v);assert.equal(trip.bookingExecuted,false);assert.equal(trip.readiness,'conditional');
  await call(path,undefined,404,1);await call('/rehearsal/trips',command,404,1);
  const visits=trip.plan.days.flatMap(d=>d.visits),v=visits.find(v=>v.kind==='place'),fixed=visits.find(v=>v.kind==='protected');
  const edit={tripId:trip.id,baseRevision:trip.revision,activityId:v.id,proposedStart:v.start+15};
  if(fixed)await call('/rehearsal/trips/edit-preview',{...edit,activityId:fixed.id},409);
  const preview=await call('/rehearsal/trips/edit-preview',edit);
  await call('/rehearsal/trips/edit-approve',{command:edit,previewFingerprint:'0'.repeat(64)},409);
  const edited=await call('/rehearsal/trips/edit-approve',{command:edit,previewFingerprint:preview.previewFingerprint});
  assert.equal(edited.trip.revision,3);
  await call('/rehearsal/trips/edit-approve',{command:edit,previewFingerprint:preview.previewFingerprint},409);
  const expected=structuredClone(c.v);expected.days.flatMap(d=>d.visits).find(row=>row.id===v.id).start+=15;
  assert.deepEqual((await call(path)).plan,expected);
  const recovered=await call('/rehearsal/sessions/'+requestId);assert.deepEqual(recovered,done);
  saved.push({command,path,expected,done,id:trip.id});
 }
 assert.equal(new Set(saved.map(x=>x.id)).size,11);
 assert.equal((await call('/rehearsal/trips')).length,11);
 assert.deepEqual(await call('/rehearsal/trips',undefined,200,1),[]);
 const other=openOwnedStore(join(directory,'general-rehearsal.sqlite'),{ownerId:'other-owner'});
 try{assert.deepEqual(other.listStoredTripRecords(),[])}finally{other.close()}
 const store=openOwnedStore(join(directory,'general-rehearsal.sqlite'),{ownerId:'trip-owner'});
 try{
  assert.equal(store.listStoredTripRecords().length,11);
  for(const row of saved)assert.deepEqual(store.readStoredTripRecord(row.id).trip.plan,row.expected);
 }finally{store.close()}
 await host.close();host=open({...options,reopen:true,syntheticResponses:{}});base=await host.listen();
 for(const row of saved){
  assert.deepEqual((await call(row.path)).plan,row.expected);
  assert.deepEqual(await call('/rehearsal/run',row.command),row.done);
  assert.deepEqual((await call('/rehearsal/trips',row.command)).trip,{id:row.id,revision:3});
 }
});

// CAL-16's original input permits an excursion within either base stay.
// Only the synthetic model output is varied, not the traveler fixture.
function multiBaseExcursions(){
 const input=profile('16'),zone='Asia/Seoul';
 const stops=[stop('seoul','سيول',zone,'2027-04-06','2027-04-09'),
  stop('suwon','سوون',zone,'2027-04-07','2027-04-07'),
  stop('busan','بوسان',zone,'2027-04-09','2027-04-12'),
  stop('ulsan','أولسان',zone,'2027-04-10','2027-04-10')];
 const days=['seoul','suwon','seoul','busan','ulsan','busan','busan'].map((id,i)=>{
  const d=day('d'+i,dateAt(input.startDate,i),stops.find(s=>s.id===id).city,zone,[visit('v'+i,'زيارة اصطناعية','موقع اصطناعي',720,30)]);
  d.legs=[localLeg('l'+i+'a','start','v'+i),localLeg('l'+i+'b','v'+i,'end')];return d;
 });
 const rail=(id,from,to,date,depart,arrive,duration)=>({...segment(id,'intercity',from,to,
  date+'T'+depart+':00+09:00',date+'T'+arrive+':00+09:00',duration),mode:'rail'});
 const intercity=[rail('out1','seoul','suwon','2027-04-07','10:00','11:00',60),
  rail('back1','suwon','seoul','2027-04-07','15:00','16:00',60),
  rail('change','seoul','busan','2027-04-09','07:00','09:00',120),
  rail('out2','busan','ulsan','2027-04-10','10:00','11:00',60),
  rail('back2','ulsan','busan','2027-04-10','15:00','16:00',60)];
 for(const [i,n] of [[1,1],[4,2]]){
  const ids=['start','out'+n+':from','out'+n+':to','v'+i,'back'+n+':from','back'+n+':to','end'];
  days[i].legs=[localLeg('x'+n+'a',ids[0],ids[1]),localLeg('x'+n+'b',ids[2],ids[3]),
   localLeg('x'+n+'c',ids[3],ids[4]),localLeg('x'+n+'d',ids[5],ids[6])];
 }
 const lodging=[{id:'base1',stopId:'seoul',nights:['2027-04-06','2027-04-07','2027-04-08'],chosenOptionId:null,options:[]},
  {id:'base2',stopId:'busan',nights:['2027-04-09','2027-04-10','2027-04-11'],chosenOptionId:null,options:[]}];
 const v=result(days,stops,{intercity,lodging,return:{stopId:'busan',place:null,segment:null}});
 const groups=['base1','base1','base1','base2','base2','base2',null];
 for(const [i,b] of v.journey.dayBindings.entries())b.lodgingGroupId=groups[i];
 return {input,v,s:snapshot(input)};
}
test('multi-base excursions retain both explicit return segments and original unknown timing, while malformed chains and actual clashes fail',()=>{
 const {s,v}=multiBaseExcursions(),raw=wrap(v),checked=review(s,raw);
 assert.equal(checked.canSave,true,JSON.stringify(checked.issues));
 assert.deepEqual(checked.claims,v);
 assert.equal(checked.normalizedLegEndpoints.length,v.days.flatMap(d=>d.legs).length);
 assert.deepEqual(checked.normalizedLegEndpoints.find(x=>x.legId==='x1a'),{dayId:'d1',legId:'x1a',fromId:'d1:start',toId:'out1:from'});
 assert.deepEqual(checked.normalizedLegEndpoints.find(x=>x.legId==='x2d'),{dayId:'d4',legId:'x2d',fromId:'back2:to',toId:'d4:end'});
 const missing=structuredClone(v);missing.journey.intercity.splice(1,1);
 assert.ok(review(s,wrap(missing)).issues.some(x=>x.code==='GENERAL_INTERCITY_CHAIN_CONFLICT'));
 const collision=structuredClone(v);collision.days[1].visits[0].start=630;
 assert.equal(review(s,wrap(collision)).canSave,false);
 const late=structuredClone(v);late.journey.intercity[2].arriveAt='2027-04-09T13:00:00+09:00';late.journey.intercity[2].durationMinutes=360;
 assert.ok(review(s,wrap(late)).issues.some(x=>x.code==='GENERAL_VISIT_TRANSPORT_CONFLICT'));
});
test('HTTP projected endpoints are separate from raw claims; unknown transport permits reviewed flexible edit and survives restart',async t=>{
 const {input,v,s}=multiBaseExcursions(),raw=wrap(v);
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-excursions-')));
 const options={directory,testOnly:true,model:'synthetic-only',owners:['owner','other'],syntheticResponses:{[s.requestFingerprint]:raw}};
 let host=open(options);t.after(async()=>{await host.close();rmSync(directory,{recursive:true,force:true})});
 let base=await host.listen();
 const call=(...args)=>nativeRehearsalCall(base,host,...args);
 const {requestId}=await call('/rehearsal/sessions',{},201),form={...input,requestId};
 const p=await call('/rehearsal/preview',{input:form}),f=await call('/rehearsal/finalize',{input:form,binding:p.binding});
 const command={requestId,binding:f.binding},done=await call('/rehearsal/run',command);
 assert.deepEqual(done.result.response,raw);assert.equal(done.review.canSave,true);
 const [a,b]=await Promise.all([call('/rehearsal/trips',command),call('/rehearsal/trips',command)]);
 assert.deepEqual(a,b);
 const path='/rehearsal/trips/'+a.trip.id,trip=await call(path);
 assert.deepEqual(trip.plan,v);assert.deepEqual(trip.normalizedLegEndpoints,done.review.normalizedLegEndpoints);
 assert.deepEqual((await call('/rehearsal/trips'))[0].normalizedLegEndpoints,trip.normalizedLegEndpoints);
 await call(path,undefined,404,1);
 const edit={tripId:trip.id,baseRevision:2,activityId:'v1',proposedStart:735};
 const preview=await call('/rehearsal/trips/edit-preview',edit);
 await call('/rehearsal/trips/edit-preview',{...edit,proposedStart:630},409);
 const edited=await call('/rehearsal/trips/edit-approve',{command:edit,previewFingerprint:preview.previewFingerprint});
 assert.equal(edited.trip.revision,3);
 const expected=structuredClone(v);expected.days[1].visits[0].start=735;
 const after=await call(path);assert.deepEqual(after.plan,expected);
 assert.deepEqual(after.normalizedLegEndpoints,trip.normalizedLegEndpoints);
 assert.ok(after.pending.some(x=>x.code==='GENERAL_DAILY_TRANSPORT_UNRESOLVED'));
 await host.close();host=open({...options,reopen:true,syntheticResponses:{}});base=await host.listen();
 assert.deepEqual(await call(path),after);assert.deepEqual(await call('/rehearsal/run',command),done);
});

test('an away-city local-only path cannot schedule a visit before the excursion arrives or after it returns',()=>{
 const {s,v}=multiBaseExcursions(),away=v.days[1];
 away.legs=[localLeg('a','start','v1'),localLeg('b','v1','end')];
 assert.equal(review(s,wrap(v)).canSave,true);
 away.visits[0].start=570;
 assert.ok(review(s,wrap(v)).issues.some(x=>x.code==='GENERAL_VISIT_TRANSPORT_CONFLICT'));
 away.visits[0].start=990;
 assert.ok(review(s,wrap(v)).issues.some(x=>x.code==='GENERAL_VISIT_TRANSPORT_CONFLICT'));
});

test('CAL18 return arrival on next local date without explicit returnArrivalDate is accepted, not fabricated',()=>{
 const source=profile('18'),s=snapshot(source),city='هونولولو',zone='Pacific/Honolulu';
 const days=['08','09','10','11','12','13','14'].map((n,i)=>day('d'+i,'2027-04-'+n,city,zone));
 const stops=[stop('hnl',city,zone,'2027-04-08','2027-04-14')];
 const back=segment('back','return','hnl','return_city','2027-04-14T18:00:00-10:00','2027-04-15T22:00:00+09:00',540);
 const v=result(days,stops,{origin:{city:'طوكيو',country:'اليابان',zone:'Asia/Tokyo'},returnCity:{city:'طوكيو',country:'اليابان',zone:'Asia/Tokyo'},
  outbound:{stopId:'hnl',place:null,segment:segment('go','outbound','origin','hnl','2027-04-08T19:00:00+09:00','2027-04-08T07:00:00-10:00',420)},
  return:{stopId:'hnl',place:null,segment:back}});
 assert.equal(review(s,wrap(v)).status,'conditional');
 assert.deepEqual(review(s,wrap(v)).claims,v);
 const dayAfter=day('backday','2027-04-15','طوكيو','Asia/Tokyo');
 dayAfter.start=1320;dayAfter.end=1380;
 const arrivalDay=structuredClone(v);arrivalDay.days.push(dayAfter);arrivalDay.journey.dayBindings.push({dayId:'backday',stopId:'return_city',lodgingGroupId:null});
 assert.equal(review(s,wrap(arrivalDay)).status,'conditional');
 const early=structuredClone(arrivalDay);early.days.at(-1).visits.push(visit('early','زيارة','مكان',1260,30));early.days.at(-1).start=1200;
 assert.ok(review(s,wrap(early)).issues.some(x=>x.code==='GENERAL_VISIT_TRANSPORT_CONFLICT'));
 const withoutFlag=snapshot({...source,travelerScenario:{...source.travelerScenario,dateLineCrossing:false}});
 assert.ok(review(withoutFlag,wrap(v)).issues.some(x=>x.code==='GENERAL_SEGMENT_LOCAL_DATE_CONFLICT'));
 const explicit=snapshot({...source,travelerScenario:{...source.travelerScenario,returnArrivalDate:'2027-04-14'}});
 assert.ok(review(explicit,wrap(v)).issues.some(x=>x.code==='GENERAL_SEGMENT_LOCAL_DATE_CONFLICT'));
 const later=structuredClone(v);later.journey.return.segment.arriveAt='2027-04-16T00:00:00+09:00';later.journey.return.segment.durationMinutes=660;
 assert.ok(review(s,wrap(later)).issues.some(x=>x.code==='GENERAL_SEGMENT_LOCAL_DATE_CONFLICT'));
 const badOffset=structuredClone(v);badOffset.journey.return.segment.arriveAt='2027-04-15T21:00:00+08:00';
 assert.ok(review(s,wrap(badOffset)).issues.some(x=>x.code==='GENERAL_SEGMENT_OFFSET_CONFLICT'));
 const unknownTime=structuredClone(v);unknownTime.journey.return.segment.arriveAt=null;
 assert.equal(review(s,wrap(unknownTime)).claims.journey.return.segment.arriveAt,null);
});

test('selected hotel checkout accepts an evidenced property name distinct from its room option, but never adds a night',()=>{
 const input=profile('10'),s=snapshot(input),v=syntheticClaim(input,['دبي']);
 const group=v.journey.lodging[0],last=v.days.at(-1);
 const identity={basis:'source_reported',citations:[{url:'https://example.invalid/hotel',quote:'Harbour House Hotel — 8 Wharf Road'}]};
 const hotel={name:'Harbour House Hotel',address:'8 Wharf Road',identity,location:identity};
 const option={id:'chosen-room',name:'Harbour House Hotel — Family Suite',area:null,address:hotel.address,
  identity,location:identity,pricePerNight:null,priceEvidence:unknown};
 group.options=[option];group.chosenOptionId=option.id;
 last.startPlace=hotel;last.endPlace=place('departure point');v.journey.dayBindings.at(-1).lodgingGroupId=group.id;
 for(const d of v.days){
  const ids=[d.id+':start',...d.visits.map(x=>x.id),d.id+':end'];
  d.legs=ids.slice(1).map((id,i)=>localLeg(d.id+'-l'+i,ids[i],id));
 }
 const before=structuredClone(v),checked=review(s,wrap(v));
 assert.equal(checked.canSave,true,JSON.stringify(checked.issues));assert.deepEqual(checked.claims,before);
 assert.equal(checked.claims.journey.lodging[0].nights.length,3);
 for(const mutate of [
  b=>{b.days.at(-1).startPlace.address='80 Other Road'},
  b=>{b.journey.lodging[0].options[0].name='Other Hotel — Family Suite'},
  b=>{b.journey.lodging[0].options[0].identity=unknown;b.journey.lodging[0].options[0].location=unknown},
  b=>{b.journey.lodging[0].nights.push(last.date)},
  b=>{b.journey.lodging[0].chosenOptionId=null}
 ]){
  const b=structuredClone(v);mutate(b);
  assert.equal(review(s,wrap(b)).canSave,false,JSON.stringify(b.journey.lodging));
 }
 const alias=structuredClone(v);alias.days.at(-1).legs[0].fromId=option.id;
 const normalized=review(s,wrap(alias));
 assert.equal(normalized.canSave,true,JSON.stringify(normalized.issues));
 assert.equal(normalized.normalizedLegEndpoints.find(x=>x.legId===last.legs[0].id).fromId,last.id+':start');
 assert.deepEqual(normalized.claims,alias);
 const roomFirst=structuredClone(v);roomFirst.journey.lodging[0].options[0].name='Family Suite — Harbour House Hotel';
 assert.equal(review(s,wrap(roomFirst)).canSave,true);
 // Language of the name is independent of the source's language.
 const translated=structuredClone(v),property='فندق الميناء';
 translated.days.at(-1).startPlace.name=property;
 translated.journey.lodging[0].options[0].name=property+' — غرفة عائلية واسعة';
 assert.equal(review(s,wrap(translated)).canSave,true);
 const wrongQuote=structuredClone(translated);
 wrongQuote.journey.lodging[0].options[0].identity={basis:'source_reported',citations:[{url:identity.citations[0].url,quote:'A different property'}]};
 assert.equal(review(s,wrap(wrongQuote)).canSave,false);
});

test('main excursion segments themselves connect evidenced day and visit anchors without redundant local transfers',()=>{
 const {s,v}=multiBaseExcursions(),d=v.days[1],out=v.journey.intercity[0],back=v.journey.intercity[1];
 const base={...place('Base terminal'),address:'1 Station Road'},away={...place('Away terminal'),address:'2 Station Road'};
 Object.assign(out,{fromPlace:base,toPlace:away});Object.assign(back,{fromPlace:away,toPlace:base});
 d.startPlace=base;d.endPlace=base;d.visits[0].place=away;d.legs=[];
 const original=structuredClone(v),checked=review(s,wrap(v));
 assert.equal(checked.canSave,true,JSON.stringify({issues:checked.issues,pending:checked.pending}));assert.deepEqual(checked.claims,original);
 assert.equal(checked.normalizedLegEndpoints.filter(x=>x.dayId===d.id).length,0);
 const mixed=structuredClone(v);
 mixed.journey.intercity[1].fromPlace={...place('Different terminal'),address:'3 Station Road'};
 mixed.days[1].legs=[localLeg('connection','v1','back1:from')];
 const mixedReview=review(s,wrap(mixed));
 assert.equal(mixedReview.canSave,true,JSON.stringify(mixedReview.issues));
 assert.deepEqual(mixedReview.claims,mixed);
 // Actual reported acceptance shape: local legs join only the two
 // interior main-segment endpoints, and main travel bounds the whole day.
 const within=structuredClone(v),exactDay=within.days[1];
 exactDay.start=600;exactDay.end=960;
 exactDay.visits[0].place={...place('Museum nearby'),address:'5 Museum Road'};
 exactDay.legs=[
  {...localLeg('interior-in','out1:to','v1',10),departAt:'2027-04-07T11:00:00+09:00',arriveAt:'2027-04-07T11:10:00+09:00'},
  {...localLeg('interior-out','v1','back1:from',10),departAt:'2027-04-07T14:20:00+09:00',arriveAt:'2027-04-07T14:30:00+09:00'}
 ];
 const exact=review(s,wrap(within));
 assert.equal(exact.canSave,true,JSON.stringify(exact.issues));
 assert.deepEqual(exact.claims,within);
 assert.equal(exact.normalizedLegEndpoints.filter(x=>x.dayId===exactDay.id).length,2);
 // The selected previous/current night's property supplies the missing
 // proof across a described boundary and a literal main-segment endpoint.
 const viaHotel=structuredClone(within),viaDay=viaHotel.days[1],group=viaHotel.journey.lodging[0];
 const proof={basis:'source_reported',citations:[{url:'https://example.invalid/base-hotel',quote:'Base Hotel — 1 Station Road'}]};
 const property={...base,name:'فندق القاعدة'};
 const hotel={...property,identity:proof,location:proof};
 group.options=[{...hotel,id:'hotel-base',area:null,pricePerNight:null,priceEvidence:unknown}];group.chosenOptionId='hotel-base';
 viaDay.startPlace={...hotel,name:hotel.name+' – نقطة الانطلاق'};
 viaDay.endPlace={...hotel,name:hotel.name+' – نقطة العودة'};
 viaHotel.journey.intercity[0].fromPlace=property;viaHotel.journey.intercity[1].toPlace=property;
 const via=review(s,wrap(viaHotel));assert.equal(via.canSave,true,JSON.stringify(via.issues));assert.deepEqual(via.claims,viaHotel);
 // The return endpoint can share a different, exact identity citation
 // with the described day end, while its literal name/address match the
 // selected hotel. Two independently proved links connect all three.
 const viaReturn=structuredClone(viaHotel),returnProof={basis:'source_reported',citations:[{url:'https://example.invalid/return-hotel',quote:'Base Hotel entrance on Station Road'}]};
 viaReturn.days[1].endPlace.identity=returnProof;
 viaReturn.journey.intercity[1].toPlace.identity=structuredClone(returnProof);
 const viaReturnReview=review(s,wrap(viaReturn));
 assert.equal(viaReturnReview.canSave,true,JSON.stringify(viaReturnReview.issues));
 assert.deepEqual(viaReturnReview.claims,viaReturn);
 assert.deepEqual(viaReturnReview.normalizedLegEndpoints,via.normalizedLegEndpoints);
 const noReturnProof=structuredClone(viaReturn);noReturnProof.days[1].endPlace.identity=unknown;
 assert.equal(review(s,wrap(noReturnProof)).canSave,false);
 const differentReturnQuote=structuredClone(viaReturn);differentReturnQuote.days[1].endPlace.identity.citations[0].quote='A different property';
 assert.equal(review(s,wrap(differentReturnQuote)).canSave,false);
 const unrelatedHotel=structuredClone(viaReturn);unrelatedHotel.journey.lodging[0].options[0].name='Another hotel at the same address';
 assert.equal(review(s,wrap(unrelatedHotel)).canSave,false);
 const unchosen=structuredClone(viaHotel);unchosen.journey.lodging[0].chosenOptionId=null;
 assert.equal(review(s,wrap(unchosen)).canSave,false);
 const noProof=structuredClone(viaHotel);noProof.days[1].startPlace.identity=unknown;
 assert.equal(review(s,wrap(noProof)).canSave,false);
 const otherAddress=structuredClone(viaHotel);otherAddress.journey.intercity[0].fromPlace={...property,address:'Different road'};
 assert.equal(review(s,wrap(otherAddress)).canSave,false);
 const missingInterior=structuredClone(within);missingInterior.days[1].legs.pop();
 assert.equal(review(s,wrap(missingInterior)).canSave,false);
 const wrongBoundary=structuredClone(within);wrongBoundary.days[1].startPlace={...place('Another place'),address:'4 Station Road'};
 assert.equal(review(s,wrap(wrongBoundary)).canSave,false);
 const travelOnly=structuredClone(v);travelOnly.days[1].visits=[];
 const travelReview=review(s,wrap(travelOnly));
 assert.equal(travelReview.canSave,true);
 assert.ok(!travelReview.pending.some(x=>x.dayId===d.id&&x.code==='LEG_MISSING'));
 for(const mutate of [
  b=>{b.days[1].visits[0].place={...b.days[1].visits[0].place,address:'different location'}},
  b=>{b.days[1].visits[0].start=630},
  b=>{b.days[1].visits[0].start=900},
  b=>{b.journey.intercity[1].toStopId='busan'},
  b=>{b.journey.intercity[0].arriveAt=null},
  b=>{b.days[1].legs=[localLeg('extra','start','v1')]}
 ]){
  const b=structuredClone(v);mutate(b);
  assert.equal(review(s,wrap(b)).canSave,false,String(mutate));
 }
 // A real away-city gap remains required when two distinct visits are present.
 const b=structuredClone(v);b.days[1].visits.push(visit('extra','another','not the station',780,30));
 assert.equal(review(s,wrap(b)).canSave,false);
});

// Away-only local days: the main segments bound the day but remain outside
// its schedule. Distinct arrival/departure points are both valid.
function awayBoundaryDay(){
 const input=profile('14'),zone='Africa/Cairo',city='القاهرة',away='الجيزة',luxor='الأقصر';
 const stops=[stop('base',city,zone,'2027-04-14','2027-04-16'),stop('away',away,zone,'2027-04-14','2027-04-14'),
  stop('next',luxor,zone,'2027-04-16','2027-04-18')];
 const d=day('d0','2027-04-14',away,zone,[visit('v0','زيارة','موقع',720,60)]);
 d.start=625;d.end=1045;
 d.startPlace={...place('Arrival terminal'),address:'1 Arrival Road'};
 d.endPlace={...place('Departure terminal'),address:'2 Departure Road'};
 d.legs=[
  {...localLeg('first','out:to','v0',15),departAt:'2027-04-14T10:25:00+02:00',arriveAt:'2027-04-14T10:40:00+02:00'},
  {...localLeg('last','v0','back:from',15),departAt:'2027-04-14T17:10:00+02:00',arriveAt:'2027-04-14T17:25:00+02:00'}];
 const f=input.fixedAppointments[0],fixed=day('d1',f.date,city,zone,[visit('fixed',f.title,f.place,f.start,f.duration,'user-fixed-1')]);
 fixed.legs=[localLeg('f1','start','fixed'),localLeg('f2','fixed','end')];
 const out={...segment('out','intercity','base','away','2027-04-14T09:30:00+02:00','2027-04-14T10:25:00+02:00',55),
  mode:'car',fromPlace:{...place('Base departure'),address:'3 Base Road'},toPlace:structuredClone(d.startPlace)};
 const back={...segment('back','intercity','away','base','2027-04-14T17:35:00+02:00','2027-04-14T18:30:00+02:00',55),
  mode:'car',fromPlace:structuredClone(d.endPlace),toPlace:{...place('Base arrival'),address:'4 Base Road'}};
 const move={...segment('move','intercity','base','next',null,null,null),mode:'rail'};
 const v=result([d,fixed,day('d3','2027-04-17',luxor,zone),day('d4','2027-04-18',luxor,zone)],stops,
  {intercity:[out,back,move],pendingTravelDates:['2027-04-16']});
 return {input,v,s:snapshot(input)};
}
test('away-only day projects proved directional main endpoints without virtual legs; retains pending travel date and protected appointment',()=>{
 const {s,v}=awayBoundaryDay(),raw=wrap(v),a=review(s,raw);
 assert.equal(a.canSave,true,JSON.stringify({issues:a.issues,pending:a.pending}));
 assert.deepEqual(a.claims,v);
 assert.deepEqual(a.normalizedLegEndpoints.filter(row=>row.dayId==='d0'),[
  {dayId:'d0',legId:'first',fromId:'d0:start',toId:'v0'},
  {dayId:'d0',legId:'last',fromId:'v0',toId:'d0:end'}]);
 assert.deepEqual(a.claims.journey.pendingTravelDates,['2027-04-16']);
 // The civil date is not the identity: a distinct bound morning program
 // in the base city can share the date without sharing any endpoint.
 const sameDate=structuredClone(v),morning=day('morning','2027-04-14','القاهرة','Africa/Cairo');
 morning.start=480;morning.end=540;
 sameDate.days.unshift(morning);
 sameDate.journey.dayBindings.unshift({dayId:morning.id,stopId:'base',lodgingGroupId:null});
 const sameDateReview=review(s,wrap(sameDate));
 assert.equal(sameDateReview.canSave,true,JSON.stringify(sameDateReview.issues));
 const omitted=structuredClone(v);omitted.journey.pendingTravelDates=[];
 const b=review(s,wrap(omitted));
 assert.equal(b.canSave,true,JSON.stringify(b.issues));
 assert.deepEqual(b.claims,omitted);
 assert.ok(b.pending.some(x=>x.code==='GENERAL_DATE_COVERAGE_MISSING'&&x.subjectId==='2027-04-16'));
 const missing=structuredClone(omitted);missing.days.splice(1,1);missing.journey.dayBindings.splice(1,1);
 assert.ok(review(s,wrap(missing)).issues.some(x=>x.code==='PROTECTED_MISSING'));
 const conflicting=structuredClone(v);conflicting.journey.pendingTravelDates.push('2027-04-15');
 assert.equal(review(s,wrap(conflicting)).canSave,false);
});
test('away-only endpoints do not excuse wrong identity, direction, time, repeated or foreign references',()=>{
 const {s,v}=awayBoundaryDay();
 for(const mutate of [
  b=>{b.days[0].startPlace.address='Different address'},
  b=>{b.days[0].endPlace.name='Different terminal'},
  b=>{b.days[0].legs[0].fromId='out:from'},
  b=>{b.days[0].legs[1].toId='back:to'},
  b=>{b.days[0].legs[1].toId='out:to'},
  b=>{b.days[0].legs[0].fromId='move:to'},
  b=>{b.days[0].start=615},
  b=>{b.days[0].end=1060},
  b=>{b.days[0].legs[0].departAt='2027-04-14T10:15:00+02:00';b.days[0].legs[0].arriveAt='2027-04-14T10:30:00+02:00'},
  b=>{b.days[0].legs.reverse()},
  b=>{b.days[1].legs[0].fromId='out:to'},
  b=>{b.days[0].legs.pop()},
  b=>{b.days[1].visits[0].start++}
 ]){
  const bad=structuredClone(v);mutate(bad);
  assert.equal(review(s,wrap(bad)).canSave,false,mutate.toString());
 }
 const one=structuredClone(v);one.days[0].legs[0].fromId='start';
 assert.equal(review(s,wrap(one)).canSave,true);
});
test('HTTP away-only draft saves and reopens partial calendar, protects fixed appointment and preserves original across restart',async t=>{
 const {input,v,s}=awayBoundaryDay(),raw=wrap(v);
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-away-boundaries-')));
 const options={directory,testOnly:true,model:'synthetic-only',owners:['owner','other'],syntheticResponses:{[s.requestFingerprint]:raw}};
 let host=open(options);t.after(async()=>{await host.close();rmSync(directory,{recursive:true,force:true})});
 let base=await host.listen();
 const call=(...args)=>nativeRehearsalCall(base,host,...args);
 const {requestId}=await call('/rehearsal/sessions',{},201),form={...input,requestId};
 const p=await call('/rehearsal/preview',{input:form}),f=await call('/rehearsal/finalize',{input:form,binding:p.binding});
 const command={requestId,binding:f.binding},done=await call('/rehearsal/run',command);
 assert.deepEqual(done.result.response,raw);assert.equal(done.review.canSave,true);
 const saved=await call('/rehearsal/trips',command),path='/rehearsal/trips/'+saved.trip.id;
 const trip=await call(path);assert.deepEqual(trip.plan,v);assert.deepEqual(trip.normalizedLegEndpoints,done.review.normalizedLegEndpoints);
 await call(path,undefined,404,1);
 const edit={tripId:trip.id,baseRevision:2,activityId:'v0',proposedStart:735};
 await call('/rehearsal/trips/edit-preview',{...edit,activityId:'fixed',proposedStart:615},409);
 const preview=await call('/rehearsal/trips/edit-preview',edit);
 await call('/rehearsal/trips/edit-approve',{command:edit,previewFingerprint:preview.previewFingerprint});
 const after=await call(path),expected=structuredClone(v);expected.days[0].visits[0].start=735;
 assert.deepEqual(after.plan,expected);
 assert.deepEqual(after.plan.days[1],v.days[1]);assert.deepEqual(after.normalizedLegEndpoints,trip.normalizedLegEndpoints);
 await host.close();host=open({...options,reopen:true,syntheticResponses:{}});base=await host.listen();
 assert.deepEqual(await call(path),after);assert.deepEqual(await call('/rehearsal/run',command),done);
});

// Explicitly distinguish preservation of a received plan from acceptance of
// its claims. This is private, receipt-bound and never booking authority.
test('native draft: schema-valid incomplete or conflicting replies survive save/reopen while approval stays blocked',async t=>{
 const modes=['missing','conflict'];
 for(const mode of modes)await t.test(mode,async t=>{
  const {input,v,s}=awayBoundaryDay();
  if(mode==='missing'){
   v.days[0].legs[0].fromId='start';v.days[0].legs.pop();
   v.days[2].visits.push(visit('independent','زيارة','موقع',720,60));
   v.days[2].legs=[localLeg('ix1','start','independent'),localLeg('ix2','independent','end')];
  }else{
   v.days[0].legs[0].fromId='out:from';
  }
  const raw=wrap(v),checked=review(s,raw);
  assert.equal(checked.canSaveDraft,true);
  assert.equal(checked.canApprove,false);
  assert.equal(checked.canSave,false);
  assert.ok(checked.approvalBlockers.length);
  if(mode==='missing'){
   assert.equal(checked.status,'conditional');
   assert.deepEqual(checked.issues,[]);
   assert.ok(checked.approvalBlockers.some(row=>row.code==='LEG_MISSING'&&row.dayId==='d0'));
  }
  const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-explicit-draft-')));
  const options={directory,testOnly:true,model:'synthetic-only',owners:['owner','other'],syntheticResponses:{[s.requestFingerprint]:raw}};
  let host=open(options);t.after(async()=>{await host.close();rmSync(directory,{recursive:true,force:true})});
  let base=await host.listen();
  const call=(...args)=>nativeRehearsalCall(base,host,...args);
  const {requestId}=await call('/rehearsal/sessions',{},201),form={...input,requestId};
  const p=await call('/rehearsal/preview',{input:form}),f=await call('/rehearsal/finalize',{input:form,binding:p.binding});
  const command={requestId,binding:f.binding},done=await call('/rehearsal/run',command);
  assert.equal(done.review.canSaveDraft,true);assert.equal(done.review.canApprove,false);
  assert.deepEqual(done.result.response,raw);
  await call('/rehearsal/trips',command,409);
  await call('/rehearsal/trips',{...command,intent:'draft'},404,1);
  await call('/rehearsal/trips',{...command,intent:'approve',plan:v},400);
  await call('/rehearsal/trips',{...command,intent:'draft',binding:{...command.binding,requestFingerprint:'0'.repeat(64)}},409);
  const draft={...command,intent:'draft'};
  const [a,b]=await Promise.all([call('/rehearsal/trips',draft),call('/rehearsal/trips',draft)]);
  assert.deepEqual(a,b);assert.equal(a.trip.revision,2);
  const path='/rehearsal/trips/'+a.trip.id,trip=await call(path);
  assert.equal(trip.readiness,'draft');assert.equal(trip.canApprove,false);assert.equal(trip.bookingExecuted,false);
  assert.deepEqual(trip.plan,v);assert.deepEqual(trip.issues,done.review.issues);
  assert.deepEqual(trip.approvalBlockers,done.review.approvalBlockers);
  assert.deepEqual(await call('/rehearsal/trips'),[trip]);await call(path,undefined,404,1);
  await call('/rehearsal/trips',{...command,intent:'approve',baseRevision:2},409);
  await call('/rehearsal/trips/edit-preview',{tripId:trip.id,baseRevision:2,activityId:'fixed',proposedStart:615},409);
  assert.deepEqual(await call(path),trip);
  await host.close();host=open({...options,reopen:true,syntheticResponses:{}});base=await host.listen();
  assert.deepEqual(await call(path),trip);assert.deepEqual(await call('/rehearsal/run',command),done);
  assert.deepEqual(await call('/rehearsal/trips',draft),a);
  if(mode==='missing'){
   const edit={tripId:trip.id,baseRevision:2,activityId:'independent',proposedStart:735};
   await call('/rehearsal/trips/edit-preview',{...edit,activityId:'v0',proposedStart:735},409);
   const preview=await call('/rehearsal/trips/edit-preview',edit);
   await call('/rehearsal/trips/edit-approve',{command:edit,previewFingerprint:preview.previewFingerprint});
   const changed=await call(path),expected=structuredClone(v);expected.days[2].visits[0].start=735;
   assert.deepEqual(changed.plan,expected);assert.equal(changed.readiness,'draft');assert.equal(changed.canApprove,false);
   assert.deepEqual(changed.approvalBlockers,trip.approvalBlockers);
   await call('/rehearsal/trips',{...command,intent:'approve',baseRevision:3},409);
   await host.close();host=open({...options,reopen:true,syntheticResponses:{}});base=await host.listen();
   assert.deepEqual(await call(path),changed);assert.deepEqual(await call('/rehearsal/run',command),done);
  }
 });
});
test('native draft: explicit approval promotes the same reviewed record, with CAS, without altering the original',async t=>{
 const {input,v,s}=awayBoundaryDay(),raw=wrap(v);
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-explicit-approval-')));
 const host=open({directory,testOnly:true,model:'synthetic-only',owners:['owner','other'],syntheticResponses:{[s.requestFingerprint]:raw}});
 t.after(async()=>{await host.close();rmSync(directory,{recursive:true,force:true})});
 const base=await host.listen(),call=(...args)=>nativeRehearsalCall(base,host,...args);
 const {requestId}=await call('/rehearsal/sessions',{},201),form={...input,requestId};
 const p=await call('/rehearsal/preview',{input:form}),f=await call('/rehearsal/finalize',{input:form,binding:p.binding});
 const command={requestId,binding:f.binding},done=await call('/rehearsal/run',command);
 assert.equal(done.review.canApprove,true);assert.equal(done.review.canSaveDraft,true);
 const saved=await call('/rehearsal/trips',{...command,intent:'draft'}),path='/rehearsal/trips/'+saved.trip.id;
 const first=await call(path);assert.equal(first.readiness,'draft');assert.deepEqual(first.plan,v);
 const edit={tripId:first.id,baseRevision:2,activityId:'v0',proposedStart:735};
 const preview=await call('/rehearsal/trips/edit-preview',edit);
 await call('/rehearsal/trips/edit-approve',{command:edit,previewFingerprint:preview.previewFingerprint});
 const edited=await call(path);assert.equal(edited.readiness,'draft');assert.equal(edited.revision,3);
 await call('/rehearsal/trips',command,409);
 await call('/rehearsal/trips',{...command,intent:'approve'},400);
 await call('/rehearsal/trips',{...command,intent:'approve',baseRevision:2},409);
 const approval={...command,intent:'approve',baseRevision:3};
 const [a,b]=await Promise.all([call('/rehearsal/trips',approval),call('/rehearsal/trips',approval)]);
 assert.deepEqual(a,b);assert.equal(a.trip.id,first.id);assert.equal(a.trip.revision,4);
 const approved=await call(path);assert.equal(approved.readiness,'conditional');assert.deepEqual(approved.plan,edited.plan);
 assert.deepEqual(approved.plan.days[1],v.days[1]);assert.equal(approved.bookingExecuted,false);
 assert.deepEqual(await call('/rehearsal/trips',{...command,intent:'draft'}),a);
 assert.deepEqual(await call('/rehearsal/run',command),done);
 assert.deepEqual(await call('/rehearsal/trips'),[approved]);
 await call('/rehearsal/trips/edit-preview',{...edit,proposedStart:740},409);
});

test('native draft: ambiguous subject identities are not safe native records; raw result is still retained',()=>{
 const {s,v}=awayBoundaryDay();
 v.days[0].visits.push({...v.days[0].visits[0],start:840});
 const checked=review(s,wrap(v));
 assert.equal(checked.canSaveDraft,false);
 assert.equal(checked.canApprove,false);
 assert.ok(checked.draftBlockers.some(item=>item.code==='GENERAL_ID_CONFLICT'));
 assert.deepEqual(checked.claims,v);
});

function oneWayDayFixture(){
 const zone='Asia/Seoul',date='2027-05-02',input={destination:'مدينتان',startDate:'2027-05-01',endDate:'2027-05-03',
  travelers:{adults:2,children:0},planning:{zone},fixedAppointments:[{date,title:'موعد محمي',place:'مكان الموعد',start:960,duration:30}]};
 const stops=[stop('old','مدينة أولى',zone,input.startDate,date),stop('new','مدينة ثانية',zone,date,input.endDate)];
 const fixed=input.fixedAppointments[0],d=day('move-day',date,stops[1].city,zone,
  [visit('fixed',fixed.title,fixed.place,fixed.start,fixed.duration,'user-fixed-1')]);
 const stamp=time=>date+'T'+time+':00+09:00';
 const timed=(id,from,to,p,a,duration)=>({...localLeg(id,from,to,duration),departAt:stamp(p),arriveAt:stamp(a)});
 d.legs=[timed('pre','start','rail:from','09:15','09:45',30),
  timed('after','rail:to','new-hotel','14:55','15:10',15),
  timed('hotel-visit','new-hotel','fixed','15:30','15:45',15),
  timed('final','fixed','end','16:30','16:45',15)];
 const move={...segment('rail','intercity','old','new',stamp('10:00'),stamp('12:40'),160),
  mode:'rail',fromPlace:place('محطة الانطلاق'),toPlace:place('محطة الوصول')};
 const hotel={...place('فندق المدينة الثانية'),id:'new-hotel',area:null,pricePerNight:null,priceEvidence:unknown};
 const days=[day('first',input.startDate,stops[0].city,zone),d,day('last',input.endDate,stops[1].city,zone)];
 const v=result(days,stops,{intercity:[move],lodging:[{id:'new-lodging',stopId:'new',nights:[date],chosenOptionId:hotel.id,options:[hotel]}]});
 v.journey.dayBindings[1].lodgingGroupId='new-lodging';
 return {s:snapshot(input),v};
}
test('one-way day validates explicit connectors on each side of a main segment without rewriting the plan',()=>{
 const {s,v}=oneWayDayFixture(),raw=wrap(v),a=review(s,raw);
 assert.equal(a.canSave,true,JSON.stringify({issues:a.issues,pending:a.pending,ends:a.normalizedLegEndpoints}));
 assert.deepEqual(a.claims,v);assert.deepEqual(a.normalizedLegEndpoints.filter(row=>row.dayId==='move-day'),[
  {dayId:'move-day',legId:'pre',fromId:'move-day:start',toId:'rail:from'},
  {dayId:'move-day',legId:'after',fromId:'rail:to',toId:'new-hotel'},
  {dayId:'move-day',legId:'hotel-visit',fromId:'new-hotel',toId:'fixed'},
  {dayId:'move-day',legId:'final',fromId:'fixed',toId:'move-day:end'}]);
 const missing=structuredClone(v);missing.days[1].legs.pop();
 const b=review(s,wrap(missing));
 assert.equal(b.canSave,false);
 assert.ok(b.pending.some(x=>x.dayId==='move-day'&&x.code==='LEG_MISSING'));
 assert.deepEqual(b.claims,missing);
});
test('one-way day does not excuse collisions, wrong references, a changed fixed appointment or missing timing',()=>{
 const {s,v}=oneWayDayFixture();
 for(const mutate of [
  b=>{b.days[1].legs[0].toId='rail:to'},
  b=>{b.days[1].legs[1].fromId='rail:from'},
  b=>{b.days[1].legs[0].arriveAt='2027-05-02T10:15:00+09:00';b.days[1].legs[0].durationMinutes=60},
  b=>{b.days[1].legs[1].departAt='2027-05-02T12:30:00+09:00';b.days[1].legs[1].arriveAt='2027-05-02T12:45:00+09:00'},
  b=>{b.days[1].visits[0].start=650},
  b=>{b.days[1].visits[0].start++},
  b=>{b.journey.intercity[0].arriveAt=null},
  b=>{b.journey.intercity[0].fromStopId='new'},
  b=>{b.days[2].legs.push(localLeg('reuse','rail:to','end'))},
  b=>{b.days[1].legs.reverse()},
  b=>{b.days[1].legs[2].fromId='other-hotel'}
 ]){
  const bad=structuredClone(v);mutate(bad);
  assert.equal(review(s,wrap(bad)).canSave,false,mutate.toString());
 }
});

function flexibleDateFixture(){
 const input={destination:'أريد رحلة هادئة إلى مدينة ساحلية مع زيارات ثقافية'};
 const dates=['2027-06-01','2027-06-02','2027-06-03'];
 const city='مدينة ساحلية',zone='Asia/Riyadh';
 const days=dates.map((date,i)=>{
  const d=day('flex'+i,date,city,zone,[visit('flex-v'+i,'زيارة مقترحة','مكان مقترح',720,60)]);
  d.legs=[localLeg('flex-a'+i,'start','flex-v'+i),localLeg('flex-b'+i,'flex-v'+i,'end')];
  return d;
 });
 const v=result(days,[stop('coast',city,zone,dates[0],dates.at(-1))]);
 v.dateProposal={startDate:dates[0],endDate:dates.at(-1),durationDays:3,reason:'فترة مقترحة من النموذج بحسب الطلب'};
 return {input,v};
}
test('flexible V4 accepts destination only, pins a separate schema and a stable request without invented dates or traveler count',()=>{
 const {input,v}=flexibleDateFixture(),s=snapshot(input),other=snapshot(input);
 const context=JSON.parse(s.requestBody.input);
 assert.equal(context.startDate,null);assert.equal(context.endDate,null);
 assert.equal(context.travelers,null);assert.equal(context.durationDays,null);
 assert.equal(s.requestFingerprint,other.requestFingerprint);assert.notEqual(s.requestId,other.requestId);
 assert.equal(s.requestBody.text.format.name,'rihla_reference_general_flexible_v4');
 assert.equal(s.taskIdentity.version,4);
 const a=review(s,wrap(v));assert.equal(a.canApprove,true,JSON.stringify(a.issues));
 assert.deepEqual(a.dateProposal,v.dateProposal);assert.deepEqual(a.claims,v);
 const dated=snapshot({...input,startDate:v.dateProposal.startDate,endDate:v.dateProposal.endDate,travelers:{adults:1,children:0}});
 assert.equal(dated.requestBody.text.format.name,'rihla_reference_general_journey_v4');
 assert.notEqual(dated.taskIdentity.fingerprint,s.taskIdentity.fingerprint);
 assert.throws(()=>review(dated,wrap(v)),/REFERENCE_RESPONSE_INVALID/);
 const question={schemaVersion:4,result:'needs_input',days:[],journey:null,dateProposal:null,question:{question:'بيان قيد جوهري',reason:'essential_input_missing'}};
 const waiting=review(s,wrap(question));assert.equal(waiting.dateProposal,null);assert.equal(waiting.canSaveDraft,false);
 assert.throws(()=>review(s,wrap({...question,dateProposal:v.dateProposal})),/GENERAL_MODEL_RESPONSE_INVALID/);
 const noProposal=structuredClone(v);delete noProposal.dateProposal;
 assert.throws(()=>review(s,wrap(noProposal)),/REFERENCE_RESPONSE_INVALID/);
 for(const mutate of [
  b=>{b.dateProposal=null},b=>{b.dateProposal.reason=' '},b=>{b.dateProposal.durationDays=2},
  b=>{b.dateProposal.endDate='2027-06-31'},b=>{b.dateProposal.endDate='2027-07-01';b.dateProposal.durationDays=31}
 ]){
  const bad=structuredClone(v);mutate(bad);
  assert.throws(()=>review(s,wrap(bad)),/GENERAL_MODEL_RESPONSE_INVALID/);
 }
});
test('flexible V4 preserves given date, duration, arrival window and fixed appointment; disagreements block approval but original remains',()=>{
 const {input,v}=flexibleDateFixture(),fixed={date:'2027-06-02',title:'موعد ثابت',place:'مكان ثابت',start:720,duration:60};
 v.days[1].visits[0]={...v.days[1].visits[0],kind:'protected',protectedActivityId:'user-fixed-1',title:fixed.title,place:place(fixed.place)};
 const form={...input,startDate:'2027-06-01',durationDays:3,planning:{zone:'Asia/Riyadh'},fixedAppointments:[fixed],
  travelerScenario:{arrival:{earliest:'2027-06-01T08:00:00+03:00',latest:'2027-06-01T09:00:00+03:00'}}};
 const s=snapshot(form);
 assert.equal(review(s,wrap(v)).canApprove,true);
 for(const request of [{...form,startDate:'2027-05-31'},{...form,durationDays:4},
  {...form,startDate:undefined,endDate:'2027-06-04'},{...form,startDate:undefined,endDate:'2027-06-03',travelerScenario:{arrival:{earliest:'2027-05-31T08:00:00+03:00',latest:'2027-05-31T09:00:00+03:00'}}}]){
  const clean=Object.fromEntries(Object.entries(request).filter(([,value])=>value!==undefined));
  const b=review(snapshot(clean),wrap(v));assert.equal(b.canApprove,false);assert.equal(b.canSaveDraft,true);
  assert.ok(b.approvalBlockers.some(x=>x.code==='GENERAL_DATE_PROPOSAL_CONFLICT'));
 }
 const changed=structuredClone(v);changed.days[1].visits[0].start++;
 assert.ok(review(s,wrap(changed)).approvalBlockers.some(x=>x.code==='PROTECTED_CONFLICT'));
 assert.throws(()=>snapshot({...input,startDate:null}),/REFERENCE_WHOLE_INPUT_INVALID/);
 assert.throws(()=>snapshot({...input,durationDays:15}),/REFERENCE_WHOLE_INPUT_INVALID/);
});
test('flexible V4 HTTP: save and reopen the proposed dates, edit a visit, explicit approval and recovery reuse one pinned raw reply',async t=>{
 const {input,v}=flexibleDateFixture(),s=snapshot(input),raw=wrap(v);
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-flex-dates-')));
 const options={directory,testOnly:true,model:'synthetic-only',owners:['owner','other'],syntheticResponses:{[s.requestFingerprint]:raw},clock:()=>Date.parse('2026-12-25T00:00:00Z')};
 let host=open(options);t.after(async()=>{await host.close();rmSync(directory,{recursive:true,force:true})});
 let base=await host.listen();const call=(...args)=>nativeRehearsalCall(base,host,...args);
 const {requestId}=await call('/rehearsal/sessions',{},201),form={...input,requestId};
 const p=await call('/rehearsal/preview',{input:form}),f=await call('/rehearsal/finalize',{input:form,binding:p.binding});
 const command={requestId,binding:f.binding},done=await call('/rehearsal/run',command);
 assert.deepEqual(done.result.response,raw);assert.deepEqual(done.review.dateProposal,v.dateProposal);
 const draft={...command,intent:'draft'},[a,b]=await Promise.all([call('/rehearsal/trips',draft),call('/rehearsal/trips',draft)]);
 assert.deepEqual(a,b);const path='/rehearsal/trips/'+a.trip.id,trip=await call(path);
 assert.equal(trip.startDate,v.dateProposal.startDate);assert.equal(trip.endDate,v.dateProposal.endDate);
 assert.deepEqual(trip.dateProposal,v.dateProposal);assert.deepEqual(trip.plan,v);assert.equal(trip.readiness,'draft');
 await call(path,undefined,404,1);
 const edit={tripId:trip.id,baseRevision:2,activityId:'flex-v1',proposedStart:750};
 const preview=await call('/rehearsal/trips/edit-preview',edit);
 await call('/rehearsal/trips/edit-approve',{command:edit,previewFingerprint:preview.previewFingerprint});
 await call('/rehearsal/trips',{...command,intent:'approve',baseRevision:2},409);
 const approval={...command,intent:'approve',baseRevision:3};
 const [approved,repeated]=await Promise.all([call('/rehearsal/trips',approval),call('/rehearsal/trips',approval)]);
 assert.deepEqual(approved,repeated);assert.equal(approved.trip.id,trip.id);
 const saved=await call(path),expected=structuredClone(v);expected.days[1].visits[0].start=750;
 assert.deepEqual(saved.plan,expected);assert.deepEqual(saved.dateProposal,v.dateProposal);assert.equal(saved.bookingExecuted,false);
 await host.close();host=open({...options,reopen:true,syntheticResponses:{}});base=await host.listen();
 assert.deepEqual(await call(path),saved);assert.deepEqual(await call('/rehearsal/run',command),done);
});

test('flexible date reference is trusted UTC request date; past proposal remains a draft, legacy snapshots still replay',()=>{
 const {input,v}=flexibleDateFixture(),runId=randomUUID(),requestId=randomUUID();
 const make=createdAt=>buildGeneralCalibrationPreview({...input,requestId},{model:'synthetic-only',runId,createdAt});
 const before=make(Date.parse('2027-05-31T23:59:00Z')),after=make(Date.parse('2027-06-04T00:01:00Z'));
 assert.equal(JSON.parse(before.requestBody.input).requestReferenceDate,'2027-05-31');
 assert.equal(JSON.parse(after.requestBody.input).requestReferenceDate,'2027-06-04');
 assert.equal(Object.hasOwn(before.input,'requestReferenceDate'),false);
 assert.equal(review(before,wrap(v)).canApprove,true);
 const stale=review(after,wrap(v));assert.equal(stale.canApprove,false);assert.equal(stale.canSaveDraft,true);
 assert.ok(stale.approvalBlockers.some(item=>item.code==='GENERAL_DATE_PROPOSAL_PAST'));
 assert.deepEqual(stale.claims,v);
 const legacy=referenceGeneralTaskDefinition({flexibleDates:true,legacyFlexibleDateAnchor:true});
 const ctx=JSON.parse(after.requestBody.input);delete ctx.requestReferenceDate;
 const older={...after,taskIdentity:{task:legacy.task,strategy:legacy.strategy,version:legacy.version,fingerprint:legacy.fingerprint},
  requestBody:{...after.requestBody,input:JSON.stringify(ctx),instructions:legacy.instructions}};
 assert.equal(review(older,wrap(v)).canApprove,true);assert.deepEqual(review(older,wrap(v)).claims,v);
 assert.throws(()=>make(Number.NaN),/Invalid time value/);
 assert.throws(()=>buildGeneralCalibrationPreview({...input,requestId,requestReferenceDate:'2020-01-01'},
  {model:'synthetic-only',runId,createdAt:Date.parse('2027-06-04')}),/REFERENCE_WHOLE_INPUT_INVALID/);
});

test('V4 travel choices prompt requests suitable flight alternatives and lodging without manufacturing missing facts; historical tasks remain readable',()=>{
 const {v}=flexibleDateFixture(),city=v.days[0].city,origin='مدينة انطلاق اختبارية';
 const input={destination:city,origin,travelerScenario:{returnCity:origin}};
 const s=snapshot(input),previous=referenceGeneralTaskDefinition({flexibleDates:true,legacyTravelOptions:true});
 assert.match(s.requestBody.instructions,/بديل آخر بالطيران نفسه/);
 assert.match(s.requestBody.instructions,/lodging\.options/);
 assert.match(s.requestBody.instructions,/null عند غياب المعلومات/);
 assert.notEqual(s.taskIdentity.fingerprint,previous.fingerprint);
 assert.deepEqual(s.requestBody.text.format,previous.format);
 const endpoint={city:origin,country:null,zone:'Asia/Riyadh'},stopId=v.journey.stops[0].id;
 const outbound=segment('flight-out','outbound','origin',stopId,null,null,null);
 outbound.alternatives=[{mode:'flight',durationMinutes:120,duration:unknown,cost:null,costEvidence:unknown,note:'خيار اصطناعي آخر'},
  {mode:'rail',durationMinutes:null,duration:unknown,cost:null,costEvidence:unknown,note:null}];
 v.journey.origin=endpoint;v.journey.returnCity=structuredClone(endpoint);
 v.journey.outbound.segment=outbound;
 v.journey.return.segment=segment('flight-return','return',stopId,'return_city',null,null,null);
 const evidence={basis:'source_reported',citations:[{url:'https://example.invalid/synthetic-hotel',quote:'اختبار: سعر الليلة'}]};
 v.journey.lodging=[{id:'stay',stopId,nights:v.days.slice(0,2).map(d=>d.date),chosenOptionId:null,
  options:[{id:'a',name:'خيار مبيت اختبار 1',area:null,address:null,identity:unknown,location:unknown,
   pricePerNight:{amount:100,currency:'SAR',unit:'room'},priceEvidence:evidence},
  {id:'b',name:'خيار مبيت اختبار 2',area:null,address:null,identity:unknown,location:unknown,pricePerNight:null,priceEvidence:unknown}]}];
 v.journey.dayBindings.slice(0,2).forEach(b=>{b.lodgingGroupId='stay'});
 const raw=wrap(v),checked=review(s,raw);
 assert.equal(checked.canSaveDraft,true);assert.deepEqual(checked.claims,v);
 const old={...s,taskIdentity:{...s.taskIdentity,fingerprint:previous.fingerprint}};
 assert.deepEqual(review(old,raw),checked);
 const {dateProposal,...datedValue}=v;
 const dated=snapshot({...input,startDate:dateProposal.startDate,endDate:dateProposal.endDate});
 const priorDated=referenceGeneralTaskDefinition({legacyTravelOptions:true});
 assert.deepEqual(review({...dated,taskIdentity:{...dated.taskIdentity,fingerprint:priorDated.fingerprint}},wrap(datedValue)),
  review(dated,wrap(datedValue)));
});
