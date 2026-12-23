// Disposable, synthetic CAL07 recovery fixture for server and web tests.
// The historical envelope uses the old projection, not a provider response.
import assert from 'node:assert/strict';
import {calibrationCase} from '../../server/reference-whole-calibration-cases.mjs';
import {calibrationTestClaims} from './traveler-calibration-cases.mjs';
import {response} from './reference-whole-model-fixture.mjs';
const unknown={basis:'unknown',citations:[]};
export function fullExcursion(){
 const run='TYO-CAL-07-20270318',raw=calibrationTestClaims(run),{input}=calibrationCase(run);
 const j=raw.journey,day=raw.days[2],[out,back]=j.travelSegments.slice(1,3),v=day.visits[0],template=day.legs[0];
 const at=clock=>day.date+'T'+clock+':00+09:00';
 day.start=540;day.end=1020;v.start=660;v.durationMinutes=60;
 day.startPlace=structuredClone(raw.days[1].startPlace);day.endPlace=structuredClone(day.startPlace);
 Object.assign(out,{departAt:at('09:15'),arriveAt:at('10:15'),durationMinutes:60});
 Object.assign(back,{departAt:at('15:30'),arriveAt:at('16:30'),durationMinutes:60});
 const leg=(id,fromId,toId,depart,arrive,durationMinutes)=>({...template,id,fromId,toId,departAt:at(depart),arriveAt:at(arrive),durationMinutes});
 day.legs=[
  leg('to-out',day.id+':start',out.id+':from','09:00','09:10',10),
  leg('from-out',out.id+':to',v.id,'10:15','10:30',15),
  leg('to-back',v.id,back.id+':from','15:00','15:10',10),
  leg('from-back',back.id+':to',day.id+':end','16:30','16:45',15)
 ];
 return {raw,input,day,out,back};
}

import {createHash} from 'node:crypto';
import {mkdtempSync,realpathSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {wholePilotPreflight} from '../../server/reference-whole-pilot-runner.mjs';
import {wholeReferencePilotReport} from '../../server/reference-whole-pilot-report.mjs';
import {REHEARSAL} from '../../server/reference-whole-pilot-selection.mjs';
function conditionalFields(raw){
 raw.days[3].visits[0].kind='event';
 const origin=raw.days.at(-1),leg=raw.days[1].legs[0];
 origin.legs=[{...leg,id:'origin-pending',fromId:origin.id+':start',toId:origin.id+':end',departAt:null,arriveAt:null,durationMinutes:null,duration:unknown}];
}
const sha=text=>createHash('sha256').update(text).digest('hex');
export function createCal07RepairFixture({fixture,transformClaims}={}){
 const x=fixture??fullExcursion(),{raw,input}=x;
 if(!fixture)conditionalFields(raw);
 transformClaims?.(raw);
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-cal07-repair-')));
 const cleanup=()=>rmSync(directory,{recursive:true,force:true});
 try{
 const runId='TYO-CAL-07-20270318';
 const env={RIHLA_WHOLE_PILOT_RUN:runId,RIHLA_CALIBRATION_WEB:runId,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
  OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:()=>assert.fail('provider call')};
 const {plan,requestFingerprint}=wholePilotPreflight(env);
 const claim={runId,requestId:input.requestId,caseId:plan.caseId,identity:plan.identity,model:plan.model,
  settings:plan.settings,requestFingerprint,transport:'configured_provider',approvalRef:'CAL07_Sentinel_'+'a'.repeat(32),
  status:'started',providerExecution:'unknown'};
 const report={...claim,status:'reported',providerExecution:'response_returned',
  ...wholeReferencePilotReport(response(raw),{env,legacyIncompleteBoundaries:true,legacyCal07:true})};
 assert.equal(report.result,'review_needed');
 const claimText=JSON.stringify(claim),reportText=JSON.stringify(report);
 const claimPath=join(directory,runId+'.claim.json'),reportPath=join(directory,runId+'.json');
 writeFileSync(claimPath,claimText,{mode:0o600});writeFileSync(reportPath,reportText,{mode:0o600});
 return {env,input,raw,claimText,reportText,claimPath,reportPath,report,cleanup,options:{directory,claimSha256:sha(claimText),reportSha256:sha(reportText)}};
 }catch(error){cleanup();throw error;}
}

// Raw V3 shape disclosed by the operator: literal station references in
// the two main segments, not pre-rewritten daily endpoint identifiers.
export function stationReferenceExcursion(){
 const fixture=fullExcursion(),{day,out,back}=fixture;
 const first=day.visits[0],second={...structuredClone(first),id:'station-proof-second-visit',start:795,durationMinutes:45};
 day.visits.push(second);
 const [approach,arrive,leave,returnToBase]=day.legs;
 const time=clock=>day.date+'T'+clock+':00+09:00';
 Object.assign(approach,{fromId:'start',toId:'station-A'});
 arrive.fromId='station-B';
 Object.assign(leave,{fromId:second.id,toId:'station-B'});
 Object.assign(returnToBase,{fromId:'station-A',toId:'end'});
 day.legs.splice(2,0,{...arrive,id:'station-proof-local',fromId:first.id,toId:second.id,
  departAt:time('12:10'),arriveAt:time('12:25'),durationMinutes:15});
 out.fromPlace={...out.fromPlace,name:'Synthetic base station (station-A)'};
 out.toPlace={...out.toPlace,name:'Synthetic away station (station-B)'};
 back.fromPlace={...back.fromPlace,name:'Synthetic away station (station-B)'};
 back.toPlace={...back.toPlace,name:'Synthetic base station (station-A)'};
 conditionalFields(fixture.raw);
 return fixture;
}

// Reproduce the newly disclosed raw checkout chain immediately after the
// round trip. All names, times and IDs are synthetic, not private records.
function moveSyntheticDay(source,target){
 const id=value=>value.startsWith(source.id+'-')||value.startsWith(source.id+':')?target.id+value.slice(source.id.length):value;
 const at=value=>value===null?null:value.replace(source.date,target.date);
 return {...source,id:target.id,date:target.date,
  visits:source.visits.map(v=>({...v,id:id(v.id)})),
  legs:source.legs.map(l=>({...l,id:id(l.id),fromId:id(l.fromId),toId:id(l.toId),departAt:at(l.departAt),arriveAt:at(l.arriveAt)}))};
}
export function checkoutStartReturn(){
 const fixture=stationReferenceExcursion(),{raw,out,back}=fixture;
 const original=raw.days[2],prior=raw.days[5],j=raw.journey;
 raw.days[2]=moveSyntheticDay(prior,original);
 raw.days[5]=moveSyntheticDay(original,prior);
 j.dayBindings[2].stopId=j.stops[0].id;j.dayBindings[5].stopId=j.stops[1].id;
 j.stops[1].arrivalDate=prior.date;j.stops[1].departureDate=prior.date;
 for(const segment of [out,back]){
  segment.departAt=segment.departAt.replace(original.date,prior.date);
  segment.arriveAt=segment.arriveAt.replace(original.date,prior.date);
 }
 const checkout=raw.days[6],group=j.lodging[0],hotel=group.options.find(o=>o.id===group.chosenOptionId),visit=checkout.visits[0];
 hotel.address='Synthetic hotel address';checkout.startPlace.address=hotel.address;
 const [first,second]=checkout.legs;
 Object.assign(first,{fromId:'start'});
 Object.assign(second,{toId:'start'});
 checkout.legs.push({...second,id:'checkout-to-terminal',fromId:'start',toId:'end',
  departAt:checkout.date+'T17:00:00+09:00',arriveAt:checkout.date+'T17:45:00+09:00',durationMinutes:45});
 return {...fixture,day:raw.days[5],checkout,hotel,visit};
}
