import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {flexiblePilotBudgetQuote,flexiblePilotRequestPlan} from '../server/flexible-pilot-admission.mjs';
import {runFlexiblePublicPilot} from '../server/flexible-pilot-runner.mjs';

function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'rihla-v28-pilot-'));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const env={RIHLA_FLEXIBLE_PILOT_ENABLED:'1',RIHLA_FLEXIBLE_PILOT_DIR:directory,RIHLA_PLAN_MODEL:'fixture-pinned-model',
  OPENAI_API_KEY:'fixture-secret-only',RIHLA_OPENAI_DAILY_LIMIT:'1',
  RIHLA_OPENAI_RATES_JSON:JSON.stringify({'fixture-pinned-model':{inputUsdPerMillion:5,cachedUsdPerMillion:1,
   outputUsdPerMillion:15,searchUsdPerCall:.01}})};
 const plan=flexiblePilotRequestPlan(env);
 const rateCard={model:env.RIHLA_PLAN_MODEL,serviceTier:'default',requestFingerprint:plan.requestFingerprint,
  inputBoundKind:'aggregate_billable_input_including_search',billingBoundRef:'fixture-bound',pricingRef:'fixture-rates',
  reviewRef:'fixture-review',maxBillableInputTokens:200000,maxBillableOutputTokens:88000,maxBillableSearchCalls:56,
  worstInputMicrosPerMillion:5000000,outputMicrosPerMillion:15000000,searchMicrosPerCall:10000,additionalMicros:100000};
 const quote=flexiblePilotBudgetQuote(env,rateCard);
 const approval={approvedMicros:quote.reservedMicros,quoteFingerprint:quote.quoteFingerprint,
  ownerRef:'fixture-owner',webReviewRef:'fixture-web'};
 const events=[];
 const ledger={reserve:(...args)=>{events.push(['reserve',...args]);return {attemptId:'fixture-attempt'}},
  finish:(...args)=>events.push(['finish',...args])};
 const raw={model:env.RIHLA_PLAN_MODEL,status:'completed',output:[{type:'message',content:[{type:'output_text',
  text:JSON.stringify({schemaVersion:2,result:'needs_input',plan:null,uncertainties:[],
   question:{field:'destination',question:'سؤال اختبار',reason:'سبب اختبار'}})}]}],
  usage:{input_tokens:1000,output_tokens:500,input_tokens_details:{cached_tokens:0},output_tokens_details:{reasoning_tokens:50}},
  privateJournal:'do-not-persist-envelope'};
 let calls=0;
 const fetcher=async(url,options)=>{
  calls++;
  assert.equal(url,'https://api.openai.com/v1/responses');
  assert.equal(options.redirect,'error');
  assert.deepEqual(JSON.parse(options.body),plan.body);
  assert.equal(options.headers.Authorization,'Bearer '+env.OPENAI_API_KEY);
  assert.ok(readdirSync(directory).includes(plan.caseId+'.reservation.json'));
  assert.equal(events[0][0],'reserve');
  return {ok:true,json:async()=>raw};
 };
 return {directory,plan,quote,events,raw,calls:()=>calls,args:{env,rateCard,approval,modelInput:JSON.parse(plan.body.input),fetcher,ledger}};
}
test('operator activation, approved exact public context, verified rates and approval are mandatory before reservation',async t=>{
 const f=fixture(t),a=f.args;
 for(const [changes,code] of [
  [{env:{...a.env,RIHLA_FLEXIBLE_PILOT_ENABLED:'0'}},'PILOT_EXECUTION_CONFIGURATION_REQUIRED'],
  [{ledger:undefined},'PILOT_EXECUTION_CONFIGURATION_REQUIRED'],
  [{modelInput:{...a.modelInput,destination:{value:'different'}}},'PILOT_PUBLIC_CONTEXT_MISMATCH'],
  [{env:{...a.env,RIHLA_OPENAI_RATES_JSON:undefined}},'PILOT_RATE_BOUND_MISMATCH'],
  [{approval:{...a.approval,approvedMicros:0}},'PILOT_BUDGET_APPROVAL_REQUIRED']
 ]){
  await assert.rejects(runFlexiblePublicPilot({...a,...changes}),{code});
 }
 assert.equal(f.calls(),0);
 assert.deepEqual(readdirSync(f.directory),[]);
});
test('single metered dispatch uses the exact approved body and persists only the structured public report',async t=>{
 const f=fixture(t),r=await runFlexiblePublicPilot(f.args);
 assert.equal(f.calls(),1);
 assert.equal(r.status,'response_review_pending');
 assert.equal(r.transport,'injected_test');
 assert.equal(r.result,'needs_input');
 assert.equal(r.budgetObservation,'reported_usage_within_reviewed_bound');
 assert.equal(r.networkExecuted,false);
 assert.equal(r.reservation.reservedMicros,f.quote.reservedMicros);
 assert.deepEqual(f.events.map(e=>e[0]),['reserve','finish']);
 const saved=readFileSync(join(f.directory,f.plan.caseId+'.report.json'),'utf8');
 assert.deepEqual(JSON.parse(saved),r);
 assert.ok(!saved.includes(f.args.env.OPENAI_API_KEY));
 assert.ok(!saved.includes(f.raw.privateJournal));
 await assert.rejects(runFlexiblePublicPilot(f.args),{code:'PILOT_ATTEMPT_ALREADY_RESERVED'});
 assert.equal(f.calls(),1);
});
test('ambiguous failure consumes the reservation and cannot dispatch again',async t=>{
 const f=fixture(t);let calls=0;
 const args={...f.args,fetcher:async()=>{calls++;throw new Error('private transport error')}};
 const result=await runFlexiblePublicPilot(args);
 assert.equal(result.status,'failed_or_unknown');
 assert.equal(result.transportAttempted,true);
 assert.equal(result.usage,null);
 assert.ok(!JSON.stringify(result).includes('private transport error'));
 assert.deepEqual(f.events.map(e=>e[0]),['reserve','finish']);
 await assert.rejects(runFlexiblePublicPilot(args),{code:'PILOT_ATTEMPT_ALREADY_RESERVED'});
 assert.equal(calls,1);
});
test('reported consumption outside the reviewed bounds requires billing review, never another dispatch',async t=>{
 const f=fixture(t);f.raw.usage.input_tokens=200001;
 const result=await runFlexiblePublicPilot(f.args);
 assert.equal(result.status,'billing_review_required');
 assert.equal(result.budgetObservation,'reported_usage_exceeds_reviewed_bound');
 assert.equal(result.providerInvoiceGuaranteed,false);
 await assert.rejects(runFlexiblePublicPilot(f.args),{code:'PILOT_ATTEMPT_ALREADY_RESERVED'});
 assert.equal(f.calls(),1);
});

test('read-only recovery binds the report to the original web request and rejects a second identity',async t=>{
 const f=fixture(t);
 const request=JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8')).request;
 const {readFlexiblePublicPilotOutcome}=await import('../server/flexible-pilot-recovery.mjs');
 const readAuthorizedContext=id=>({request:{...request,requestId:id},selectedPlaces:[],protectedBookings:[],fixedAppointments:[]});
 const args={env:f.args.env,rateCard:f.args.rateCard,request,readAuthorizedContext,testOnly:true};
 assert.equal(readFlexiblePublicPilotOutcome(args),null);
 const draftId='00000000-0000-4000-8000-000000000099';
 await runFlexiblePublicPilot({...f.args,attemptBinding:{requestId:request.requestId,draftId}});
 const result=readFlexiblePublicPilotOutcome(args);
 assert.equal(result.status,'clarification');
 assert.equal(result.outcome.requestId,request.requestId);
 assert.equal(result.outcome.draftId,draftId);
 assert.deepEqual(result.outcome.sources,[]);
 assert.deepEqual(readFlexiblePublicPilotOutcome(args),result);
 assert.throws(()=>readFlexiblePublicPilotOutcome({...args,testOnly:false}),{code:'PILOT_RECOVERY_BINDING_MISMATCH'});
 assert.throws(()=>readFlexiblePublicPilotOutcome({...args,request:{...request,requestId:'00000000-0000-4000-8000-000000000098'}}),{code:'PILOT_RECOVERY_BINDING_MISMATCH'});
 assert.throws(()=>readFlexiblePublicPilotOutcome({...args,readAuthorizedContext:()=>null}),{code:'FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED'});
 assert.equal(f.calls(),1);
});
test('in-flight and over-bound responses are not published by read-only recovery',async t=>{
 const f=fixture(t);
 const request=JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8')).request;
 const {readFlexiblePublicPilotOutcome}=await import('../server/flexible-pilot-recovery.mjs');
 const readAuthorizedContext=()=>({request,selectedPlaces:[],protectedBookings:[],fixedAppointments:[]});
 const args={env:f.args.env,rateCard:f.args.rateCard,request,readAuthorizedContext,testOnly:true};
 let release,notify;
 const gate=new Promise(resolve=>{release=resolve}),entered=new Promise(resolve=>{notify=resolve});
 const original=f.args.fetcher;
 f.raw.usage.input_tokens=200001;
 const work=runFlexiblePublicPilot({...f.args,attemptBinding:{requestId:request.requestId,draftId:'00000000-0000-4000-8000-000000000099'},
  fetcher:async(...p)=>{notify();await gate;return original(...p)}});
 try{
  await entered;
  assert.deepEqual(readFlexiblePublicPilotOutcome(args),{status:'unknown_outcome',requestId:request.requestId,outcome:null});
 }finally{release()}
 await work;
 assert.deepEqual(readFlexiblePublicPilotOutcome(args),{status:'unavailable',requestId:request.requestId,outcome:null});
 assert.equal(f.calls(),1);
});

test('corrupt pilot receipts and reports never look like a missing attempt or trigger another dispatch',async t=>{
 const f=fixture(t);
 const request=JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8')).request;
 const {readFlexiblePublicPilotOutcome}=await import('../server/flexible-pilot-recovery.mjs');
 const readAuthorizedContext=()=>({request,selectedPlaces:[],protectedBookings:[],fixedAppointments:[]});
 const args={env:f.args.env,rateCard:f.args.rateCard,request,readAuthorizedContext,testOnly:true};
 await runFlexiblePublicPilot({...f.args,attemptBinding:{requestId:request.requestId,draftId:'00000000-0000-4000-8000-000000000099'}});
 const expected={status:'unknown_outcome',requestId:request.requestId,outcome:null};
 for(const name of ['reservation','report']){
  const path=join(f.directory,f.plan.caseId+'.'+name+'.json'),original=readFileSync(path,'utf8');
  for(const broken of ['null','false','42','[]','"invalid"','{']){
   writeFileSync(path,broken);
   assert.deepEqual(readFlexiblePublicPilotOutcome(args),expected);
  }
  for(const broken of [{missing:true},{invalid:true}]){
   writeFileSync(path,JSON.stringify(broken));
   assert.throws(()=>readFlexiblePublicPilotOutcome(args),{code:'PILOT_RECOVERY_BINDING_MISMATCH'});
  }
  writeFileSync(path,original);
 }
 assert.equal(readFlexiblePublicPilotOutcome(args).status,'clarification');
 await assert.rejects(runFlexiblePublicPilot(f.args),{code:'PILOT_ATTEMPT_ALREADY_RESERVED'});
 assert.equal(f.calls(),1);
});

test('loopback review host uses the app transport, one metered pilot dispatch and one save',async t=>{
 const f=fixture(t);
 const {createFlexiblePilotWebReviewServer}=await import('../server/flexible-pilot-web-review.mjs');
 const {default:fx}=await import('../mobile/ui/unified-fixture-client.cjs');
 const {default:apiSource}=await import('../mobile/ui/api-source.cjs');
 const {default:tr}=await import('../mobile/ui/trip-request-model.cjs');
 const scenario=JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8'));
 f.raw.output[0].content[0].text=JSON.stringify(scenario.model);
 assert.throws(()=>createFlexiblePilotWebReviewServer({...f.args,fetcher:globalThis.fetch}),{code:'PILOT_REVIEW_TRANSPORT_REQUIRED'});
 const server=createFlexiblePilotWebReviewServer(f.args);
 const base=await server.listen();
 t.after(()=>new Promise(resolve=>server.server.close(resolve)));
 const health=await (await fetch(base+'/health')).json();
 assert.equal(health.providerResponses,'injected_test');
 assert.equal(health.openaiConfigured,false);
 const api=fx.fixtureApi(apiSource.createApiSource({base,token:server.token}));
 const now=Date.parse('2026-12-14T08:00:00Z');
 let req=tr.newRequest({id:'review',now});
 for(const [key,value] of Object.entries({destination:'مدريد وإشبيلية',origin:'الرياض',adults:2,children:1})){req=tr.setField(req,key,value)}
 const id=fx.newRequestId();
 assert.equal(fx.requestBody(req,null,id).ok,false);
 assert.equal(f.calls(),0);
 const approved=fx.requestBody(tr.grantConsent(req,null,now),null,id);
 assert.equal(approved.ok,true);
 const other={...approved.body,context:{...approved.body.context,destination:{value:'غرناطة',source:'typed'}}};
 await assert.rejects(api.start(other),{status:403});
 assert.equal(f.calls(),0);
 const ready=await api.start(approved.body);
 assert.equal(ready.status,'draft_ready');
 const view=fx.attemptView(ready,id);
 assert.equal(view.kind,'plan');
 assert.equal(view.view.program.days.length,4);
 assert.equal(f.calls(),1);
 assert.deepEqual(await api.recover(approved.body),ready);
 assert.deepEqual(await api.start(approved.body),ready);
 const saved=await api.save(view.save);
 assert.deepEqual(await api.save(view.save),saved);
 assert.deepEqual(await api.read(saved.id),saved);
 assert.equal((await api.list()).trips.length,1);
 assert.equal((await api.recover(approved.body)).status,'saved');
 await assert.rejects(api.start({...approved.body,requestId:fx.newRequestId()}),{status:409});
 assert.equal(f.calls(),1);
 assert.deepEqual(f.events.map(e=>e[0]),['reserve','finish']);
 // A new in-memory review session does not claim durable trip storage.
 // Its shared on-disk pilot receipt still forbids another dispatch.
 const restarted=createFlexiblePilotWebReviewServer(f.args);
 const reopened=await restarted.listen();
 t.after(()=>new Promise(resolve=>restarted.server.close(resolve)));
 const recovery=fx.fixtureApi(apiSource.createApiSource({base:reopened,token:restarted.token}));
 assert.equal((await recovery.recover(approved.body)).status,'unavailable');
 assert.equal((await recovery.start(approved.body)).status,'unavailable');
 assert.equal(f.calls(),1);
});

test('provider web startup is fail-closed, does not reserve or dispatch on startup',async t=>{
 const f=fixture(t);
 const {createFlexiblePilotProviderWebServer}=await import('../server/flexible-pilot-web-review.mjs');
 const {env,rateCard,approval}=f.args;
 assert.throws(()=>createFlexiblePilotProviderWebServer({env,rateCard,approval}),{code:'PILOT_WEB_ACTIVATION_REQUIRED'});
 const enabled={...env,RIHLA_FLEXIBLE_PILOT_WEB_ENABLED:'1'};
 assert.throws(()=>createFlexiblePilotProviderWebServer({env:enabled,rateCard,approval:null}),{code:'PILOT_BUDGET_APPROVAL_REQUIRED'});
 assert.throws(()=>createFlexiblePilotProviderWebServer({env:{...enabled,OPENAI_API_KEY:''},rateCard,approval}),{code:'PILOT_EXECUTION_CONFIGURATION_REQUIRED'});
 assert.deepEqual(readdirSync(f.directory),[]);
 const host=createFlexiblePilotProviderWebServer({env:enabled,rateCard,approval});
 const base=await host.listen();
 t.after(()=>new Promise(resolve=>host.server.close(resolve)));
 const health=await (await fetch(base+'/health')).json();
 assert.equal(health.providerResponses,'live_public_pilot');
 assert.equal(health.openaiConfigured,true);
 const res=await fetch(base+'/unified-trip-fixture/requests',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
 assert.equal(res.status,401);
 assert.deepEqual(readdirSync(f.directory),[]);
 assert.equal(f.calls(),0);
});
test('disposable review fixture uses no operator configuration and supports the acceptance harness',async t=>{
 const {createFlexiblePilotReviewFixture}=await import('../server/flexible-pilot-review-fixture.mjs');
 const {default:fx}=await import('../mobile/ui/unified-fixture-client.cjs');
 const {default:source}=await import('../mobile/ui/api-source.cjs');
 const h=createFlexiblePilotReviewFixture();
 const base=await h.listen();
 t.after(()=>new Promise(resolve=>h.server.close(resolve)));
 const request=JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8')).request;
 const api=fx.fixtureApi(source.createApiSource({base,token:h.token}));
 const ready=await api.start(request);
 assert.equal(ready.status,'draft_ready');
 assert.equal(h.calls(),1);
 assert.deepEqual(await api.recover(request),ready);
 assert.equal(h.calls(),1);
});
