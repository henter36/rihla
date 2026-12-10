import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openUsageLedger} from '../server/provider-usage.mjs';

const script=fileURLToPath(new URL('../scripts/research-v3-pilot.mjs',import.meta.url));
const date=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
function setup(t){
 const cwd=mkdtempSync(join(tmpdir(),'rihla-v3-launch-'));
 t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const env={OPENAI_MODEL:'synthetic-test-model',RIHLA_GENERATION_HOSTS:'www.madrid.es,madrid.es',RIHLA_OPENAI_DAILY_LIMIT:'0',RIHLA_USAGE_DB:join(cwd,'usage.sqlite')};
 const run=(args,extra={})=>spawnSync(process.execPath,[script,...args],{cwd,env:{...env,...extra},encoding:'utf8'});
 return {run,cwd};
}
test('V3 pilot plan reports inherited budgets without a key, database or network',t=>{
 const {run,cwd}=setup(t);
 const result=run(['--plan','case-a',date]);
 assert.equal(result.status,0,result.stderr);
 const plan=JSON.parse(result.stdout);
 assert.equal(plan.status,'plan_only');
 assert.equal(plan.modelBudget.providerRequests,4);
 assert.equal(plan.dailyAttemptLimit,0);
 assert.equal(plan.notFinancialCap,true);
 assert.equal(plan.routeReviewIncluded,false);
 assert.equal(existsSync(join(cwd,'.rihla-research')),false);
 assert.equal(existsSync(join(cwd,'usage.sqlite')),false);
});
test('V3 pilot refuses an invalid ID, missing key or disabled live quota before creating a database',t=>{
 const {run,cwd}=setup(t);
 const invalid=run(['--approved-live','../escape',date]);
 assert.equal(invalid.status,1);assert.match(invalid.stderr,/PILOT_ARGUMENTS_INVALID/);
 const missing=run(['--approved-live','case-a',date]);
 assert.equal(missing.status,1);assert.match(missing.stderr,/PILOT_KEY_REQUIRED/);
 const disabled=run(['--approved-live','case-a',date],{OPENAI_API_KEY:'synthetic-never-send'});
 assert.equal(disabled.status,1);assert.match(disabled.stderr,/PROVIDER_DAILY_LIMIT_DISABLED/);
 assert.equal(existsSync(join(cwd,'.rihla-research')),false);
 assert.equal(existsSync(join(cwd,'usage.sqlite')),false);
});

test('V3 live preflight requires priced budget configuration before opening storage',t=>{
 const {run,cwd}=setup(t);
 const env={OPENAI_API_KEY:'synthetic-never-send',RIHLA_OPENAI_DAILY_LIMIT:'4'};
 const missing=run(['--approved-live','case-b',date],env);
 assert.equal(missing.status,1);assert.match(missing.stderr,/PILOT_RATES_REQUIRED/);
 const rates=JSON.stringify({'synthetic-test-model':{inputUsdPerMillion:2,cachedUsdPerMillion:1,outputUsdPerMillion:8,searchUsdPerCall:0.01}});
 const cap=run(['--approved-live','case-b',date],{...env,RIHLA_OPENAI_RATES_JSON:rates});
 assert.equal(cap.status,1);assert.match(cap.stderr,/PILOT_USD_CAP_INVALID/);
 const bound=run(['--approved-live','case-b',date],{...env,RIHLA_OPENAI_RATES_JSON:rates,RIHLA_PILOT_USD_CAP:'4'});
 assert.equal(bound.status,1);assert.match(bound.stderr,/PILOT_INPUT_BOUND_REQUIRED/);
 assert.equal(existsSync(join(cwd,'usage.sqlite')),false);
});

test('V3 live launcher refuses a priced request before provider ledger reservation',t=>{
 const {run,cwd}=setup(t);
 const rates=JSON.stringify({'synthetic-test-model':{inputUsdPerMillion:2,cachedUsdPerMillion:1,outputUsdPerMillion:8,searchUsdPerCall:0.01}});
 const env={OPENAI_API_KEY:'synthetic-never-send',OPENAI_MODEL:'synthetic-test-model',RIHLA_OPENAI_DAILY_LIMIT:'4',RIHLA_OPENAI_RATES_JSON:rates,RIHLA_PILOT_USD_CAP:'0.000001',RIHLA_PILOT_INPUT_TOKEN_BOUND:'1000000'};
 const result=run(['--approved-live','case-c',date],env);
 assert.equal(result.status,1,result.stderr);
 const report=JSON.parse(result.stdout);
 assert.equal(report.status,'failed');
 assert.equal(report.code,'PILOT_USD_CAP_REACHED');
 assert.deepEqual(report.usage,[]);
 assert.equal(report.financialBudget.attempts,0);
 const ledger=openUsageLedger(join(cwd,'usage.sqlite'));
 try{
  const row=ledger.status(env).providers.find(p=>p.provider==='openai');
  assert.equal(row.attempts,0);
 }finally{ledger.close()}
});
