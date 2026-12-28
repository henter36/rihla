import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,realpathSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {buildGeneralCalibrationPreview} from '../server/reference-general-calibration-input.mjs';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';
import {summarizeGeneralReadback} from '../scripts/research-general-readback-diagnostics.mjs';
import {readGeneralOperatorStore} from '../scripts/research-general-operator-readback.mjs';

const owner='private-test-owner',model='synthetic-readback';
const unknown={basis:'unknown',citations:[]};
const place=name=>({name,address:'PRIVATE TEST ADDRESS',identity:unknown,location:unknown});
const hotel=place('PRIVATE HOTEL');
const input={destination:'PRIVATE CITY',startDate:'2027-06-01',endDate:'2027-06-03',travelers:{adults:1,children:0},
 planning:{zone:'Asia/Riyadh'},fixedAppointments:[{date:'2027-06-01',title:'PRIVATE FIXED',place:'PRIVATE PLACE',start:720,duration:60}]};
const wrap=v=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(v)}]}],
 usage:{input_tokens:100,input_tokens_details:{cached_tokens:0},output_tokens:200,output_tokens_details:{reasoning_tokens:20}}});
function visit(i){
 return {id:'private-visit-'+i,title:i===0?'PRIVATE FIXED':'PRIVATE VISIT',place:place('PRIVATE PLACE'),
  kind:i===0?'protected':'place',protectedActivityId:i===0?'user-fixed-1':null,start:720,durationMinutes:60,duration:unknown,
  dateEvidence:unknown,hours:unknown,openingStart:null,openingEnd:null,summary:null,price:null,priceEvidence:unknown,
  availability:'unknown',availabilityEvidence:unknown,note:null};
}
function dailyLeg(id,fromId,toId){
 return {id,fromId,toId,mode:'walk',departAt:null,arriveAt:null,durationMinutes:15,duration:unknown,note:null};
}
function day(i){
 const id='private-day-'+i,v=visit(i);
 return {id,date:'2027-06-0'+(i+1),zone:input.planning.zone,city:input.destination,start:540,end:1200,
  startPlace:hotel,endPlace:place('PRIVATE END'),visits:[v],legs:[dailyLeg(id+'-a','start',v.id),dailyLeg(id+'-b',v.id,'end')],
  preliminaryOptions:[],freeTimeNote:null};
}
function fixture(){
 const days=[0,1,2].map(i=>day(i));
 const group={id:'private-group',stopId:'private-stop',nights:[input.startDate,'2027-06-02'],chosenOptionId:'private-hotel',
  options:[{id:'private-hotel',name:hotel.name,area:null,address:hotel.address,identity:unknown,location:unknown,pricePerNight:null,priceEvidence:unknown}]};
 return {schemaVersion:4,result:'plan',question:null,days,journey:{origin:null,returnCity:null,
  stops:[{id:'private-stop',city:input.destination,country:null,zone:input.planning.zone,arrivalDate:input.startDate,departureDate:input.endDate}],
  outbound:{stopId:'private-stop',place:null,segment:null},return:{stopId:'private-stop',place:null,segment:null},intercity:[],lodging:[group],
  dayBindings:days.map(d=>({dayId:d.id,stopId:'private-stop',lodgingGroupId:group.id})),pendingTravelDates:[],estimatedTotalCost:null}};
}
const snapshot=()=>buildGeneralCalibrationPreview({...input,requestId:randomUUID()},{model,runId:randomUUID()});
test('readback distinguishes a preserved draft, its actual approval blockers, and a safe candidate on an unaffected day',()=>{
 const v=fixture();v.days[1].legs.pop();const original=wrap(v),unchanged=structuredClone(original),s=snapshot();
 const check=summarizeGeneralReadback(s,original);
 assert.equal(check.canSave,false);assert.equal(check.canSaveDraft,true);assert.equal(check.canApprove,false);
 assert.ok(check.approvalBlockers.some(row=>row.code==='LEG_MISSING'&&row.dayNumber===2));
 assert.deepEqual(check.draftBlockers,[]);
 assert.equal(check.editSample.status,'candidate_found');assert.equal(check.editSample.dayNumber,3);
 assert.deepEqual(original,unchanged);
 assert.equal(check.checkoutBindings.length,1);assert.equal(check.checkoutBindings[0].acceptedByReview,true);
 assert.equal(check.checkoutBindings[0].previousSelectedSameOption,true);
 assert.doesNotMatch(JSON.stringify(check),/PRIVATE|private-|2027-06/);
});
test('readback checkout signals explain selection, prior night and identity without changing approval',()=>{
 const s=snapshot(),v=fixture(),valid=summarizeGeneralReadback(s,wrap(v));
 assert.equal(valid.canApprove,true);assert.equal(valid.checkoutBindings[0].startMatchesIdentity,true);
 const wrong=structuredClone(v);wrong.journey.lodging[0].chosenOptionId=null;
 const check=summarizeGeneralReadback(s,wrap(wrong)),[checkout]=check.checkoutBindings;
 assert.equal(check.canApprove,false);assert.equal(check.canSaveDraft,true);
 assert.ok(check.approvalBlockers.some(row=>row.code==='GENERAL_DAY_BINDING_CONFLICT'&&row.dayNumber===3));
 assert.equal(checkout.chosenOptionPresent,false);assert.equal(checkout.acceptedByReview,false);
 assert.equal(checkout.lastNightIsDayBefore,true);
 assert.equal(checkout.previousDaySameGroup,true);
 const other=structuredClone(v);other.days[2].startPlace=place('PRIVATE DIFFERENT HOTEL');
 const bad=summarizeGeneralReadback(s,wrap(other));
 assert.equal(bad.checkoutBindings[0].startMatchesIdentity,false);assert.equal(bad.canApprove,false);
 assert.doesNotMatch(JSON.stringify(bad),/PRIVATE|private-|2027-06/);
});
test('readback separates needs-input, invalid structure and a sample with no eligible flexible visit',()=>{
 const s=snapshot(),needs=summarizeGeneralReadback(s,wrap({schemaVersion:4,result:'needs_input',days:[],journey:null,
  question:{question:'PRIVATE QUESTION',reason:'essential_input_missing'}}));
 assert.equal(needs.status,'needs_input');assert.equal(needs.canSaveDraft,false);assert.equal(needs.editSample.status,'not_a_plan');
 assert.doesNotMatch(JSON.stringify(needs),/PRIVATE/);
 const invalid=summarizeGeneralReadback(s,wrap({schemaVersion:4,days:[]}));
 assert.equal(invalid.canSaveDraft,false);assert.deepEqual(invalid.issues,['GENERAL_MODEL_RESPONSE_INVALID']);
 const v=fixture();
 for(const d of v.days.slice(1)){d.visits=[];d.legs=[dailyLeg(d.id+'-a','start','end')]}
 const read=summarizeGeneralReadback(s,wrap(v));
 assert.equal(read.canApprove,true);assert.deepEqual(read.editSample,{status:'no_sample_match',tested:0,remaining:0});
 assert.equal(summarizeGeneralReadback(s,null),null);
});
test('private replay of an archived response returns draft and checkout evidence without modifying any store bytes or calling again',async t=>{
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-readback-diagnostics-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01},now=Date.now();
 const grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:directory,ownerId:owner,decisionRef:'synthetic-only',
  model,approvedAt:now-10000,expiresAt:now+3600000,maxRequests:1,perRequestMicros:10000000,totalMicros:10000000,
  inputTokenAllowance:500000,timeoutMs:900000,requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 const v=fixture();v.days[1].legs.pop();let attempts=0;
 const db=openGeneralOperatorAccess(directory,{testOnly:true,model,env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},
  grant,testTransport:async()=>{attempts++;return wrap(v)}});
 let requestId;
 try{
  const access=db.forOwner(owner),session=access.createSession();requestId=session.requestId;
  const form={...input,requestId},preview=access.preview(form);
  access.finalize(form,preview.binding);
  assert.equal((await access.run(requestId,preview.binding)).status,'completed');
 }finally{db.close()}
 const files=()=>new Map(readdirSync(directory).sort((a,b)=>a.localeCompare(b)).filter(name=>!name.endsWith('-shm')&&!name.endsWith('-wal')).map(name=>[name,readFileSync(join(directory,name))]));
 const before=files(),result=readGeneralOperatorStore(directory,owner,{testOnly:true,requestIds:[requestId]});
 assert.equal(result.networkRequests,0);assert.equal(result.claims.length,1);
 assert.equal(result.claims[0].publishedStandardEstimate.status,'synthetic_not_billed');
 assert.equal(result.claims[0].publishedStandardEstimate.estimatedUsd,null);
 assert.equal(result.claims[0].estimatedReportedUsd,0.0005);
 assert.equal(result.claims[0].review.canSaveDraft,true);assert.equal(result.claims[0].review.canApprove,false);
 assert.equal(result.claims[0].review.editSample.dayNumber,3);assert.equal(result.claims[0].review.checkoutBindings[0].acceptedByReview,true);
 assert.deepEqual(files(),before);assert.equal(attempts,1);
 assert.equal(readGeneralOperatorStore(directory,'other',{testOnly:true}).claims.length,0);
});

test('readback reports flight and lodging choices and unknowns without leaking names, pricing values, or locations',()=>{
 const v=fixture(),s=snapshot(),j=v.journey,stopId=j.stops[0].id;
 // Synthetic partial travel claims are inspected, not approved or completed.
 j.outbound.segment={id:'private-flight',role:'outbound',fromStopId:'origin',toStopId:stopId,
  fromPlace:null,toPlace:null,mode:'flight',departAt:null,arriveAt:null,timing:unknown,durationMinutes:null,duration:unknown,
  cost:null,costEvidence:unknown,alternatives:[{mode:'flight',durationMinutes:120,duration:unknown,
   cost:{amount:98765,currency:'SAR',unit:'person'},costEvidence:unknown,note:'PRIVATE AIRLINE'}],note:null};
 j.lodging[0].options.push({id:'private-next-option',name:'PRIVATE OTHER HOTEL',area:null,address:null,identity:unknown,location:unknown,
  pricePerNight:{amount:76543,currency:'SAR',unit:'room'},priceEvidence:unknown});
 const raw=wrap(v),original=structuredClone(raw),read=summarizeGeneralReadback(s,raw);
 assert.equal(read.canSaveDraft,true);
 assert.deepEqual(read.travelChoices.outbound,{segmentProvided:true,mode:'flight',alternatives:1,flightOptions:2,
  pricesProvided:1,pricesUnknown:1,durationsUnknown:1,departTimeKnown:false,arriveTimeKnown:false});
 assert.equal(read.travelChoices.return.segmentProvided,false);
 assert.deepEqual(read.travelChoices.lodging,{groups:1,nights:2,options:2,groupsWithoutOptions:0,selectionsUnknown:0,pricesUnknown:1,addressesUnknown:1});
 assert.doesNotMatch(JSON.stringify(read),/PRIVATE|private-|98765|76543/);
 assert.deepEqual(raw,original);
});
