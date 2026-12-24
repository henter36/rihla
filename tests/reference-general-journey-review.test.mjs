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
