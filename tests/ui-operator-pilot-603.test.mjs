import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createApiSource} from '../mobile/ui/api-source.cjs';
import {pendingTab} from '../mobile/ui/pending-tab.cjs';
import {wholeSource,prepareOperatorRequest,PILOT_INPUT_ERROR} from '../mobile/ui/whole-source.cjs';
import {sourceNote} from '../mobile/ui/unified-fixture-client.cjs';
import nt from '../mobile/ui/new-trip-model.cjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';

const base='http://127.0.0.1:8788',token='rihla-fixture-'+'ab'.repeat(32);
const health={fixture:true,mode:'whole-reference-operator-pilot',generationStrategy:'reference_model',referenceWholeJourneyVersion:2,providerResponses:'operator-pilot'};
const injected={...health,providerResponses:'operator-pilot-test'};
const synthetic={...health,mode:'synthetic-whole-reference-fixture',providerResponses:'synthetic'};
const id='11111111-1111-4111-8111-111111111111';
const now=Date.parse('2026-12-19T12:00:00Z');
const form={...nt.initialForm(now),wholeJourney:true,origin:'الرياض',destination:'مدريد وإشبيلية',startDate:'2026-12-22',days:4,adults:2,children:1};
const body=nt.buildRequest(form,id,now);
const response=(status,data)=>({ok:status>=200&&status<300,status,json:async()=>data});

test('only the exact local operator health tuple and temporary session enable the approved web path',()=>{
 for(const h of [health,injected]){
  const source=createApiSource({base,token,health:h,fetcher:()=>assert.fail('construction must not dispatch')});
  assert.equal(source.operatorPilot,true);
  assert.equal(wholeSource(h),h.providerResponses);
  assert.equal(typeof source.acceptWholeJob,'function');
 }
 const source=createApiSource({base,token,health:synthetic});
 assert.equal(source.operatorPilot,false);
 assert.equal(typeof source.acceptWholeJob,'function');
 for(const patch of [{fixture:false},{mode:'other'},{generationStrategy:'other'},{referenceWholeJourneyVersion:1},{providerResponses:'synthetic'}]){
  assert.throws(()=>createApiSource({base,token,health:{...health,...patch}}));
 }
 for(const address of ['https://example.test','http://127.0.0.1:8787','http://localhost.evil.test:8788']){
  assert.throws(()=>createApiSource({base:address,token,health}));
 }
 assert.throws(()=>createApiSource({base,token:token.slice(0,-16),health}));
 assert.match(sourceNote(health.providerResponses).text,/لا يثبت/);
 assert.match(sourceNote(injected.providerResponses).text,/اصطناعي/);
});

test('the actual dated form normalizes to the approved public case without invented choices',()=>{
 const actual=prepareOperatorRequest(body);
 const approved={requestId:id,origin:'الرياض',originCountry:'السعودية',destination:'مدريد وإشبيلية',startDate:'2026-12-22',endDate:'2026-12-25',travelers:{adults:2,children:1},consent:true};
 assert.deepEqual(referenceWholeInput({...actual,originCountry:approved.originCountry}),referenceWholeInput(approved));
 assert.deepEqual(actual.planning,{});
 assert.ok(!Object.hasOwn(actual,'activityPreferences'));
 for(const change of [{origin:'جدة'},{children:0},{wholeMode:'walk'},{basePlace:'فندق'},{interests:['food']}]){
  assert.throws(()=>prepareOperatorRequest(nt.buildRequest({...form,...change},id,now)),{code:PILOT_INPUT_ERROR});
 }
});

test('operator acceptance checks the fixed id before sending and never resends an existing uncertain job',async()=>{
 let existing=null;const calls=[];
 const source=createApiSource({base,token,health:injected,fetcher:async(url,init)=>{
  calls.push({url,method:init.method,body:init.body&&JSON.parse(init.body)});
  assert.equal(init.headers.Authorization,'Bearer '+token);
  if(init.method==='GET')return existing?response(200,existing):response(404,{error:'NOT_FOUND'});
  existing={requestId:id,status:'unknown_outcome'};
  return response(202,existing);
 }});
 assert.equal(calls.length,0);
 await assert.rejects(source.acceptWholeJob({...body,origin:'جدة'}),{code:PILOT_INPUT_ERROR});
 assert.equal(calls.length,0);
 assert.deepEqual(await source.acceptWholeJob(body),existing);
 assert.deepEqual(await source.acceptWholeJob(body),existing);
 assert.deepEqual(calls.map(c=>c.method),['GET','POST','GET']);
 assert.equal(calls[0].url,base+'/itineraries/jobs/'+id);
 assert.equal(calls[1].url,base+'/itineraries/jobs');
 assert.deepEqual(calls[1].body,prepareOperatorRequest(body));
});

test('an uncertain or unauthorized read never falls through to a POST',async()=>{
 for(const status of [401,408,500]){
  let count=0;
  const source=createApiSource({base,token,health,fetcher:async(_url,init)=>{
   count++;
   assert.equal(init.method,'GET');
   return response(status,{error:'SESSION_NOT_LIVE'});
  }});
  await assert.rejects(source.acceptWholeJob(body),{status});
  assert.equal(count,1);
 }
});

test('same-tab operator recovery is encrypted and isolated from synthetic, injected and other sessions',async t=>{
 const slots=new Map();
 globalThis.window={sessionStorage:{getItem:key=>slots.get(key),setItem:(key,value)=>slots.set(key,value),removeItem:key=>slots.delete(key)}};
 t.after(()=>{delete globalThis.window});
 const record=JSON.stringify({requestId:id,destination:form.destination});
 assert.equal(await pendingTab(base,token,health).save(record),true);
 assert.equal(await pendingTab(base,token,health).read(),record);
 for(const h of [injected,synthetic])assert.equal(await pendingTab(base,token,h).read(),null);
 assert.equal(await pendingTab(base,token.replace(/b$/,'c'),health).read(),null);
 assert.equal(await pendingTab('http://localhost:8788',token,health).read(),null);
 const stored=JSON.stringify([...slots]);
 for(const secret of [token,id,form.destination])assert.ok(!stored.includes(secret));
});


test('operator recovery displays a read-only path even if the original inputs are unavailable',()=>{
 const flow=readFileSync(new URL('../mobile/ui/screens/NewTripFlow.js',import.meta.url),'utf8');
 assert.match(flow,/const recoveringPilot=step==='basics'&&api\.operatorPilot&&!!attempt/);
 const card=flow.slice(flow.indexOf('{recoveringPilot&&<Card'),flow.indexOf("{step==='basics'&&!recoveringPilot&&<>"));
 assert.match(card,/استرجع الطلب السابق دون بحث جديد/);
 assert.match(card,/onPress=\{checkPrevious\}/);
 assert.doesNotMatch(card,/<Basics|اقترح البرنامج|nt\.SEND_NOTE|formError/);
 assert.match(flow,/{step==='basics'&&!recoveringPilot&&<>/);
 assert.match(flow,/{step==='basics'&&!recoveringPilot&&form\.fromBooking/);
 const read=flow.slice(flow.indexOf('const checkPrevious=()=>{'),flow.indexOf('const back='));
 assert.match(read,/return readBack\(attempt\)/);
 assert.doesNotMatch(read,/generate\(|submit\(|nt\.check|api\.requestId/);
 const panel=flow.slice(flow.indexOf("{step==='outcome'"),flow.indexOf("{step==='route'&&note"));
 assert.ok(panel.includes('outcome&&<IncompleteProgram api={api} outcome={outcome} attempt={attempt}'));
 assert.ok(panel.includes('checkPrevious={checkPrevious} onExit={exitOutcome}'));
 const outcome=flow.slice(flow.indexOf('function IncompleteProgram('),flow.indexOf('function GenerationProgress('));
 assert.match(outcome,/api\.operatorPilot\?'لم يُحفظ هذا البرنامج\. يمكنك قراءة نتيجة المعايرة نفسها دون إرسال جديد\.':outcome\.hint/);
 assert.match(outcome,/api\.operatorPilot&&attempt&&<Button.*onPress=\{checkPrevious\}/);
 assert.doesNotMatch(panel+outcome,/approveReference|saveReference|onPress=\{generate\}/);
});

const {discoverPilot,pilotReminder,pilotStatusText,pilotWaitView}=await import('../mobile/ui/operator-recovery.cjs');
function freshSource(status,data,calls){
 return createApiSource({base,token,health:injected,fetcher:async(url,init)=>{
  calls.push([init.method,url]);
  if(url===base+'/itineraries/request-id')return response(200,{requestId:id});
  return response(status,data);
 }});
}
test('fresh operator session discovers an uncertain request without storage or dispatch',async()=>{
 const calls=[];
 const source=freshSource(200,{requestId:id,status:'unknown_outcome'},calls);
 const record=await discoverPilot(source);
 assert.equal(record.requestId,id);
 assert.equal(pilotReminder(record).readOnly,true);
 assert.match(pilotReminder(record).text,/لن نعيد/);
 assert.deepEqual(calls,[['GET',base+'/itineraries/request-id'],['GET',base+'/itineraries/jobs/'+id]]);
});
test('only a genuine job miss allows a fresh form, while an earlier tab stays recoverable',async()=>{
 const calls=[];
 const source=freshSource(404,{error:'NOT_FOUND'},calls);
 assert.equal(await discoverPilot(source),null);
 source.pendingTab={read:async()=>JSON.stringify(nt.pendingRecord(id,'مدريد وإشبيلية'))};
 assert.equal((await discoverPilot(source)).requestId,id);
 for(const status of [401,403,404,503])await assert.rejects(discoverPilot(freshSource(status,{error:'OTHER'},calls)));
 await assert.rejects(discoverPilot(freshSource(200,{requestId:'other'},calls)));
 await assert.rejects(discoverPilot({operatorPilot:true,get:async()=>{throw Object.assign(new Error(),{status:404,code:'NOT_FOUND'})}}));
 assert.equal(await discoverPilot({operatorPilot:false}),null);
 assert.ok(calls.every(([method])=>method==='GET'));
});
test('recover a draft, leave a saved trip to My Trips and keep diagnostics out of the reminder',async()=>{
 const calls=[];
 const record=await discoverPilot(freshSource(200,{requestId:id,status:'draft_ready',diagnostics:'private'},calls));
 assert.equal(record.requestId,id);
 assert.ok(!JSON.stringify(pilotReminder(record)).includes('private'));
 assert.equal(await discoverPilot(freshSource(200,{requestId:id,status:'saved',savedTripId:'saved'},calls)),null);
 assert.ok(calls.every(([method])=>method==='GET'));
});

test('operator status distinguishes unavailable, waiting and draft without implying dispatch or save',async()=>{
 for(const [status,expected] of [['unavailable',/لا يتوفر برنامج/],['queued',/لم يُحفظ/],
  ['running',/لم يُحفظ/],['draft_ready',/قبل الحفظ/],['unknown_outcome',/لم تتضح/],['other',/لم تتضح/]]){
  const calls=[];
  const record=await discoverPilot(freshSource(200,{requestId:id,status},calls));
  const reminder=pilotReminder(record);
  assert.equal(reminder.readOnly,true);
  assert.equal(reminder.text,pilotStatusText(status));
  assert.match(reminder.text,expected);
  assert.doesNotMatch(reminder.text,/ابدأ من جديد|الطلب محفوظ|انتهت مدتها/);
  assert.deepEqual(calls.map(([method])=>method),['GET','GET']);
 }
 assert.match(pilotStatusText(),/لم تتضح/);
});

test('operator waiting copy preserves the stage and does not change the regular traveler outcome',()=>{
 const outcome=Object.freeze({kind:'wait',stage:'planning',text:'original'});
 assert.strictEqual(pilotWaitView(outcome,'running',false),outcome);
 assert.deepEqual(pilotWaitView(outcome,'running',true),{...outcome,text:pilotStatusText('running')});
 assert.equal(outcome.text,'original');
});
