import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {APPROVED_WHOLE_PILOT_RUN,runApprovedWholePilot,runApprovedWholePilotFromWeb,wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
import {referenceWholeTaskDefinition} from '../server/reference-whole-task-definition.mjs';

const runId=APPROVED_WHOLE_PILOT_RUN;
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-public-pilot-'));
 const env={RIHLA_REFERENCE_PILOT:'1',RIHLA_PLAN_MODEL:'sample-model',OPENAI_API_KEY:'synthetic-only',
  RIHLA_REFERENCE_PILOT_DIR:dir,RIHLA_USAGE_DB:join(dir,'usage.sqlite'),RIHLA_OPENAI_DAILY_LIMIT:'2'};
 const ledger=openUsageLedger(env.RIHLA_USAGE_DB);
 t.after(()=>{ledger.close();rmSync(dir,{recursive:true,force:true})});
 return {env,ledger,dir};
}
function reply(){
 const reason=referenceWholeTaskDefinition().format.schema.properties.question.anyOf[0].properties.reason.enum[0];
 const text=JSON.stringify({schemaVersion:3,result:'needs_input',days:[],journey:null,question:{question:'سؤال اصطناعي',reason}});
 return {status:'completed',model:'sample-model',usage:{input_tokens:20,output_tokens:40,input_tokens_details:{cached_tokens:0}},
  output:[{type:'web_search_call',status:'completed'},{type:'message',content:[{type:'output_text',text}]}]};
}
const read=(dir,name)=>JSON.parse(readFileSync(join(dir,name),'utf8'));
const claims=dir=>readdirSync(dir).filter(name=>name.endsWith('.json'));
function openAIUsage(ledger,env){return ledger.status(env).providers.find(row=>row.provider==='openai')}
test('preflight is free, exposes configuration not the key, and never declares financial authorization',()=>{
 const env={RIHLA_PLAN_MODEL:'sample-model',OPENAI_API_KEY:'synthetic-only',RIHLA_OPENAI_DAILY_LIMIT:'1'};
 const pre=wholePilotPreflight(env);
 assert.equal(pre.networkExecuted,false);
 assert.equal(pre.plan.dispatchApproved,false);
 assert.equal(pre.plan.monetaryCap,false);
 assert.equal(pre.configuration.keyConfigured,true);
 assert.equal(pre.configuration.rates,null);
 assert.equal(pre.requestFingerprint.length,64);
 assert.equal(JSON.stringify(pre).includes(env.OPENAI_API_KEY),false);
 assert.equal(wholePilotPreflight({OPENAI_MODEL:'legacy'}).requestFingerprint,null);
});
test('wrong approval or absent configuration is refused before claim or provider attempt',async t=>{
 const {env,ledger,dir}=setup(t);
 let calls=0;
 const fetcher=async()=>{calls++;throw new Error('must not reach provider')};
 await assert.rejects(runApprovedWholePilot('other-run',{env,ledger,fetcher}),{code:'PILOT_RUN_NOT_APPROVED'});
 for(const missing of ['RIHLA_REFERENCE_PILOT','RIHLA_PLAN_MODEL','OPENAI_API_KEY','RIHLA_REFERENCE_PILOT_DIR','RIHLA_USAGE_DB','RIHLA_OPENAI_DAILY_LIMIT']){
  const variant={...env};delete variant[missing];
  await assert.rejects(runApprovedWholePilot(runId,{env:variant,ledger,fetcher}),{code:'PILOT_CONFIGURATION_REQUIRED'});
 }
 await assert.rejects(runApprovedWholePilot(runId,{env,fetcher}),{code:'PILOT_CONFIGURATION_REQUIRED'});
 assert.equal(calls,0);
 assert.deepEqual(claims(dir),[]);
 assert.equal(openAIUsage(ledger,env).attempts,0);
});
test('exclusive claim precedes one metered request; report never relabels injected transport as live',async t=>{
 const {env,ledger,dir}=setup(t);let calls=0;
 const pre=wholePilotPreflight(env);
 const fetcher=async(url,options)=>{
  calls++;
  const receipt=read(dir,runId+'.claim.json');
  assert.equal(receipt.status,'started');
  assert.equal(receipt.requestFingerprint,pre.requestFingerprint);
  assert.equal(receipt.transport,'injected_test');
  assert.equal(url,'https://api.openai.com/v1/responses');
  assert.deepEqual(JSON.parse(options.body),pre.plan.requestBody);
  assert.equal(openAIUsage(ledger,env).attempts,1);
  return {ok:true,json:async()=>reply()};
 };
 const result=await runApprovedWholePilot(runId,{env,fetcher,ledger});
 assert.equal(result.status,'reported');
 assert.equal(result.result,'needs_input');
 assert.equal(result.providerExecution,'response_returned');
 assert.equal(result.transport,'injected_test');
 assert.equal(result.searchObserved,true);
 assert.equal(result.usage.estimatedUsd,null);
 assert.equal(result.bookingExecuted,false);
 assert.deepEqual(read(dir,runId+'.json'),result);
 await assert.rejects(runApprovedWholePilot(runId,{env,fetcher,ledger}),{code:'PILOT_RUN_ALREADY_CLAIMED'});
 assert.equal(calls,1);
 assert.equal(openAIUsage(ledger,env).attempts,1);
 assert.equal(JSON.stringify(result).includes(env.OPENAI_API_KEY),false);
});
test('ambiguous connection failure consumes the one claim and never retries; report omits raw error',async t=>{
 const {env,ledger,dir}=setup(t);let calls=0;
 const fetcher=async()=>{calls++;throw new Error('raw confidential transport error')};
 const result=await runApprovedWholePilot(runId,{env,fetcher,ledger});
 assert.equal(result.status,'failed_or_unknown');
 assert.equal(result.providerExecution,'unknown');
 assert.equal(result.errorCode,'PROVIDER_UNAVAILABLE');
 assert.equal(JSON.stringify(result).includes('confidential'),false);
 assert.equal(read(dir,runId+'.claim.json').status,'started');
 await assert.rejects(runApprovedWholePilot(runId,{env,fetcher,ledger}),{code:'PILOT_RUN_ALREADY_CLAIMED'});
 assert.equal(calls,1);
 assert.equal(openAIUsage(ledger,env).attempts,1);
});
test('two operator invocations racing in the same directory cannot dispatch twice',async t=>{
 const {env,ledger}=setup(t);let calls=0,release;
 const wait=new Promise(resolve=>{release=resolve});
 const fetcher=async()=>{calls++;await wait;return {ok:true,json:async()=>reply()}};
 const first=runApprovedWholePilot(runId,{env,fetcher,ledger});
 await assert.rejects(runApprovedWholePilot(runId,{env,fetcher,ledger}),{code:'PILOT_RUN_ALREADY_CLAIMED'});
 release();
 await first;
 assert.equal(calls,1);
 assert.equal(openAIUsage(ledger,env).attempts,1);
});

test('a surviving report is also a terminal receipt even if its claim file is absent',async t=>{
 const {env,ledger,dir}=setup(t);let calls=0;
 writeFileSync(join(dir,runId+'.json'),'{}');
 await assert.rejects(runApprovedWholePilot(runId,{env,ledger,fetcher:async()=>{calls++;throw new Error('must not dispatch')}}),
  {code:'PILOT_RUN_ALREADY_CLAIMED'});
 assert.equal(calls,0);
 assert.equal(openAIUsage(ledger,env).attempts,0);
});

test('second Sol profile preserves the original claim and uses a separate single-use open-search request',async t=>{
 const {env,ledger,dir}=setup(t);
 const run2='MAD-SEV-WHOLE-02-20261219';
 const next={...env,RIHLA_WHOLE_PILOT_RUN:run2,RIHLA_PLAN_MODEL:'gpt-6.2-sol'};
 const oldFiles=[runId+'.claim.json',runId+'.json'];
 for(const name of oldFiles)writeFileSync(join(dir,name),'original evidence',{flag:'wx'});
 const plan=wholePilotPreflight(next);
 let calls=0;
 await assert.rejects(runApprovedWholePilot(run2,{env:next}),{code:'PILOT_WEB_ENTRY_REQUIRED'});
 const fetcher=async(_url,options)=>{
  calls++;
  const body=JSON.parse(options.body);
  assert.deepEqual(body,plan.plan.requestBody);
  assert.equal(body.model,'gpt-6.2-sol');
  assert.equal(body.reasoning.effort,'medium');
  assert.equal(body.max_tool_calls,16);
  assert.equal(body.max_output_tokens,24000);
  assert.equal(body.tools[0].type,'web_search');
  assert.equal(body.tools[0].filters?.allowed_domains,undefined);
  assert.equal(read(dir,run2+'.claim.json').requestFingerprint,plan.requestFingerprint);
  return {ok:true,json:async()=>({...reply(),model:body.model})};
 };
 assert.equal((await runApprovedWholePilot(run2,{env:next,ledger,fetcher})).result,'needs_input');
 await assert.rejects(runApprovedWholePilot(run2,{env:next,ledger,fetcher}),{code:'PILOT_RUN_ALREADY_CLAIMED'});
 await assert.rejects(runApprovedWholePilot(runId,{env:next,ledger,fetcher}),{code:'PILOT_RUN_NOT_APPROVED'});
 for(const name of oldFiles)assert.equal(readFileSync(join(dir,name),'utf8'),'original evidence');
 assert.equal(calls,1);
 assert.equal(openAIUsage(ledger,next).attempts,1);
});

test('live Sol web requires a private current approval for the exact request; native transport is stubbed',async t=>{
 const {env,ledger,dir}=setup(t);
 const runId='MAD-SEV-WHOLE-02-20261219';
 const opt={...env,RIHLA_WHOLE_PILOT_RUN:runId,RIHLA_PLAN_MODEL:'gpt-6.2-sol',RIHLA_WHOLE_SOL_LIVE_WEB:'1'};
 const p=wholePilotPreflight(opt),now=Date.now();
 const approval={version:1,scope:'one_live_open_search_from_operator_web',runId,
  requestId:'6e1dccfe-de15-4bde-baa4-506254ae67b8',model:'gpt-6.2-sol',requestFingerprint:p.requestFingerprint,
  decisionRef:'Sentinel_0123456789abcdef0123456789abcdef',approvedAt:now-1000,expiresAt:now+60000,
  usageDatabase:opt.RIHLA_USAGE_DB};
 const path=join(dir,runId+'.approval.json');
 const write=value=>writeFileSync(path,JSON.stringify(value),{mode:0o600});
 const old=join(dir,APPROVED_WHOLE_PILOT_RUN+'.claim.json');
 writeFileSync(old,'old claim');
 let calls=0;
 t.mock.method(globalThis,'fetch',async(_url,options)=>{
  calls++;
  assert.equal(options.headers.Authorization,'Bearer synthetic-only');
  assert.deepEqual(JSON.parse(options.body),p.plan.requestBody);
  assert.equal(read(dir,runId+'.claim.json').approvalRef,approval.decisionRef);
  return {ok:true,json:async()=>({...reply(),model:approval.model})};
 });
 const fetcher=globalThis.fetch;
 const invoke=(env=opt)=>runApprovedWholePilotFromWeb(runId,{env,fetcher});
 await assert.rejects(invoke(),{code:'PILOT_OWNER_APPROVAL_REQUIRED'});
 for(const altered of [{runId:'other'},{requestId:'other'},{requestFingerprint:'bad'},{expiresAt:now-1},
  {approvedAt:now+10000},{expiresAt:now+3600001},{usageDatabase:'/elsewhere'},{scope:'wrong'},{decisionRef:'bad'}]){
  write({...approval,...altered});
  await assert.rejects(invoke(),{code:'PILOT_OWNER_APPROVAL_REQUIRED'});
 }
 write(approval);
 await assert.rejects(invoke({...opt,RIHLA_WHOLE_SOL_LIVE_WEB:'0'}),{code:'PILOT_OWNER_APPROVAL_REQUIRED'});
 await assert.rejects(runApprovedWholePilot(runId,{env:opt,fetcher}),{code:'PILOT_WEB_ENTRY_REQUIRED'});
 await assert.rejects(runApprovedWholePilotFromWeb(runId,{env:opt,ledger,fetcher:async()=>{throw new Error('no')} }),
  {code:'PILOT_LIVE_DIRECTORY_REHEARSAL_FORBIDDEN'});
 assert.equal(calls,0);
 assert.equal(openAIUsage(ledger,opt).attempts,0);
 assert.equal((await invoke()).approvalRef,approval.decisionRef);
 await assert.rejects(invoke(),{code:'PILOT_RUN_ALREADY_CLAIMED'});
 assert.equal(calls,1);
 assert.equal(openAIUsage(ledger,opt).attempts,1);
 assert.equal(readFileSync(old,'utf8'),'old claim');
});
