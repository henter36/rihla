import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
import {wholeReferencePilotCase,wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {ORIGINAL_RUN,SECOND_RUN,SECOND_ID} from '../server/reference-whole-pilot-selection.mjs';
import {runWholeReferenceAcceptance} from '../scripts/research-whole-reference-acceptance.mjs';
import {rawPlan,response} from './helpers/reference-whole-model-fixture.mjs';

const original={RIHLA_PLAN_MODEL:'sample-model',RIHLA_WHOLE_PILOT_RUN:ORIGINAL_RUN};
const second={RIHLA_PLAN_MODEL:'gpt-6.2-sol',RIHLA_WHOLE_PILOT_RUN:SECOND_RUN};
const cli=fileURLToPath(new URL('../scripts/research-whole-reference-acceptance.mjs',import.meta.url));
function captured(env,value=rawPlan()){
 const {plan,requestFingerprint,approvedRunId}=wholePilotPreflight(env);
 const claim={runId:approvedRunId,caseId:plan.caseId,identity:plan.identity,model:plan.model,settings:plan.settings,requestFingerprint,
  transport:'injected_test',status:'started',providerExecution:'unknown'};
 const measured=wholeReferencePilotReport(response(value),{env});
 const report={...claim,status:'reported',...measured,providerExecution:'response_returned'};
 return [JSON.stringify(claim),JSON.stringify(report)];
}
function assertAccepted(result,env,id){
 assert.equal(result.runId,env.RIHLA_WHOLE_PILOT_RUN);
 assert.equal(result.fixtureRequestId,id);
 assert.equal(result.acceptance.status,'passed');
 assert.equal(result.acceptance.sameJourney,true);
 assert.equal(result.acceptance.sameView,true);
 assert.equal(result.providerCalls,0);
 assert.equal(result.networkExecuted,false);
 assert.equal(result.providerExecutionVerified,false);
 assert.equal(result.bookingExecuted,false);
 assert.deepEqual(result.acceptance.records,{attempts:1,drafts:0,trips:1});
}

test('strict offline acceptance uses the selected second run and its actual fixture request identity',()=>{
 const pair=captured(second);
 const result=runWholeReferenceAcceptance(...pair,{env:second});
 assertAccepted(result,second,SECOND_ID);
 assert.throws(()=>runWholeReferenceAcceptance(...pair),{code:'REFERENCE_WHOLE_REPLAY_INVALID'});
});

test('strict offline acceptance preserves the first run default and refuses mixing approved runs',()=>{
 const firstPair=captured(original),secondPair=captured(second);
 const firstSol=captured({...original,RIHLA_PLAN_MODEL:second.RIHLA_PLAN_MODEL});
 assertAccepted(runWholeReferenceAcceptance(...firstPair),original,wholeReferencePilotCase(original).input.requestId);
 assert.throws(()=>runWholeReferenceAcceptance(...firstPair,{env:second}),{code:'PILOT_RUN_NOT_APPROVED'});
 assert.throws(()=>runWholeReferenceAcceptance(...firstSol,{env:second}),{code:'REFERENCE_WHOLE_REPLAY_INVALID'});
 assert.throws(()=>runWholeReferenceAcceptance(secondPair[0],firstPair[1],{env:second}),{code:'REFERENCE_WHOLE_REPLAY_INVALID'});
 assert.throws(()=>runWholeReferenceAcceptance(...secondPair,{env:{...second,RIHLA_WHOLE_PILOT_RUN:'unauthorized'}}),{code:'PILOT_RUN_NOT_APPROVED'});
});

function writePair(dir,env,pair){
 const paths=[join(dir,env.RIHLA_WHOLE_PILOT_RUN+'.claim.json'),join(dir,env.RIHLA_WHOLE_PILOT_RUN+'.json')];
 paths.forEach((path,i)=>writeFileSync(path,pair[i],{mode:0o600}));
 return paths;
}
function invoke(dir,env){
 // No inherited provider credentials, no dispatch. The CLI selects fixed names.
 return spawnSync(process.execPath,['--no-warnings',cli],{
  encoding:'utf8',env:{...env,RIHLA_REFERENCE_PILOT_DIR:dir}
 });
}
test('CLI accepts both selected runs from the same private directory without mutating either pair',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-second-acceptance-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const firstPair=captured(original),secondPair=captured(second);
 const paths=[...writePair(dir,original,firstPair),...writePair(dir,second,secondPair)];
 for(const env of [original,second]){
  const result=invoke(dir,env);
  assert.equal(result.status,0,result.stderr);
  assertAccepted(JSON.parse(result.stdout),env,wholeReferencePilotCase(env).input.requestId);
 }
 const rejected=invoke(dir,{...second,RIHLA_PLAN_MODEL:'not-approved'});
 assert.equal(rejected.status,1);
 assert.equal(rejected.stderr.trim(),'PILOT_RUN_NOT_APPROVED');
 assert.equal(rejected.stdout,'');
 assert.deepEqual(paths.map(path=>readFileSync(path,'utf8')),[...firstPair,...secondPair]);
});

test('second run review candidate never becomes an accepted fixture or gets a saved request identity',()=>{
 const claims=rawPlan();claims.journey.origin.city='different';
 const result=runWholeReferenceAcceptance(...captured(second,claims),{env:second});
 assert.deepEqual(result.acceptance,{status:'not_saved',reason:'review_needed'});
 assert.equal(Object.hasOwn(result,'fixtureRequestId'),false);
 assert.equal(result.providerCalls,0);
 assert.throws(()=>runWholeReferenceAcceptance(...captured(second,claims),{env:{...second,RIHLA_PLAN_MODEL:'not-approved'}}),{code:'PILOT_RUN_NOT_APPROVED'});
});
