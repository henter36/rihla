import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema} from './contract-response-check.mjs';
import {runFlexiblePlanJourneyFixture} from '../server/flexible-plan-journey-fixture.mjs';

const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-flexible.json',import.meta.url),'utf8'));
function fixture(){
 const request=structuredClone(example.request);
 request.context.origin={value:'الرياض',source:'typed'};
 request.context.returnCity={value:'جدة',source:'typed'};
 request.context.party={value:{adults:2,children:1,ages:[null]},source:'typed'};
 request.context.protectedBookingRefs=['synthetic-booking-id'];
 request.context.selectedPlaceRefs=['synthetic-place-id'];
 request.context.fixedAppointmentRefs=['synthetic-appointment-id'];
 request.context.messages=[{text:'مبيتان مختلفان، حسب المسار'}];
 request.timing.startDate='2027-01-03';
 const trusted={request:structuredClone(request),
  selectedPlaces:[{ref:'synthetic-place-id',text:'حديقة اختبار'}],
  protectedBookings:[{ref:'synthetic-booking-id',text:'مبيت اختبار محمي'}],
  fixedAppointments:[{ref:'synthetic-appointment-id',text:'موعد اختبار ثابت'}]};
 const plan={...structuredClone(example.flexible.plan),experiences:[]};
 const model={schemaVersion:1,result:'flexible',plan,uncertainties:[],question:null};
 const calls=[];
 const raw={status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(model)}]}]};
 const fetcher=async(url,options)=>{
  calls.push({url,body:JSON.parse(options.body),headers:options.headers});
  return {ok:true,json:async()=>raw};
 };
 const input={request,draftId:example.flexible.draftId,revision:1,readAuthorizedContext:()=>trusted,
  fetcher,readObservations:()=>[]};
 return {input,trusted,calls,raw};
}
test('flexible journey sends approved origin, return, preferences and resolved facts without raw identifiers',async()=>{
 const {input,calls}=fixture(),before=structuredClone(input.request);
 assertSchema('UnifiedTripRequestProposed',input.request);
 const outcome=await runFlexiblePlanJourneyFixture(input);
 assertSchema('UnifiedTripOutcomeProposed',outcome);
 assert.equal(calls.length,1);
 const {body}=calls[0],context=JSON.parse(body.input);
 assert.equal(body.store,false);
 assert.equal(body.tool_choice,'auto');
 assert.equal(body.text.format.name,'rihla_flexible_plan_v1');
 assert.equal(context.origin.value,'الرياض');
 assert.equal(context.returnCity.value,'جدة');
 assert.deepEqual(context.party.value.ages,[null]);
 assert.equal(context.timing.startDate,'2027-01-03');
 assert.equal(context.timing.endDate,null);
 assert.deepEqual(context.messages,input.request.context.messages);
 assert.deepEqual(context.protectedBookings,['مبيت اختبار محمي']);
 assert.deepEqual(context.selectedPlaces,['حديقة اختبار']);
 assert.deepEqual(context.fixedAppointments,['موعد اختبار ثابت']);
 for(const secret of [input.request.requestId,input.request.authorizationRef,'synthetic-booking-id','synthetic-place-id','synthetic-appointment-id']){
  assert.ok(!body.input.includes(secret));
 }
 assert.deepEqual(input.request,before);
 assert.equal(outcome.kind,'flexible');
});
test('modified request or missing owner reference prevents transport',async()=>{
 for(const change of [
  f=>{f.input.request.context.messages.push({text:'تغيير المبيت'})},
  f=>{f.trusted.protectedBookings=[]},
  f=>{f.input.readAuthorizedContext=()=>null}
 ]){
  const f=fixture();change(f);
  await assert.rejects(runFlexiblePlanJourneyFixture(f.input),e=>['FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED','FLEXIBLE_FIXTURE_CONTEXT_MISMATCH'].includes(e.code));
  assert.equal(f.calls.length,0);
 }
});
test('changed protected facts or revoked authorization during transport cannot publish result',async()=>{
 for(const change of [
  f=>{f.trusted.protectedBookings[0].text='مبيت مختلف'},
  f=>{f.trusted.request.authorizationRef=null}
 ]){
  const f=fixture(),fetcher=f.input.fetcher;
  f.input.fetcher=async(...args)=>{const response=await fetcher(...args);change(f);return response};
  await assert.rejects(runFlexiblePlanJourneyFixture(f.input),e=>['FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED','FLEXIBLE_FIXTURE_CONTEXT_MISMATCH'].includes(e.code));
  assert.equal(f.calls.length,1);
 }
});
test('no default fetch or retry after provider failure',async()=>{
 const {input}=fixture();
 await assert.rejects(runFlexiblePlanJourneyFixture({...input,fetcher:globalThis.fetch}),{code:'FLEXIBLE_FIXTURE_ACCESS_REQUIRED'});
 let attempts=0;
 await assert.rejects(runFlexiblePlanJourneyFixture({...input,fetcher:async()=>{attempts++;return {ok:false,status:503}}}),{code:'PROVIDER_ERROR'});
 assert.equal(attempts,1);
});
