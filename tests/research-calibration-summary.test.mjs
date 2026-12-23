import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,linkSync,symlinkSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {summarizeCalibrations} from '../scripts/research-calibration-summary.mjs';

const cli=fileURLToPath(new URL('../scripts/research-calibration-summary.mjs',import.meta.url));
const runs=['MAD-SEV-CAL-04-20270122','CPT-CAL-05-20270215','PAR-CAL-06-20270202','TYO-CAL-07-20270318','IST-CAL-08-20270205'];
function fixtures(t){
 const dir=mkdtempSync(join(tmpdir(),'private-calibration-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return runs.map((runId,i)=>{
  const code='CAL0'+(i+4),model='gpt-6.2-sol',identity={task:'private-task'};
  const claim={runId,caseId:runId.slice(0,-9),status:'started',providerExecution:'unknown',
   model,identity,requestFingerprint:String(i).repeat(64),approvalRef:code+'_Sentinel_'+'a'.repeat(32),
   settings:{reasoning:{effort:'medium'}},transport:'configured_provider'};
  const report={...claim,status:'reported',providerExecution:'response_returned',requestedModel:model,expectedIdentity:identity,
   bookingExecuted:false,networkExecutedByReport:false,elapsedMs:4321,result:'review_needed',
   transportDiagnostic:{outcome:'response_received',providerRequestId:'req_private'},
   costBasis:'estimated_from_reported_usage_not_invoice',usage:{inputTokens:700,cachedTokens:100,outputTokens:501,searchCalls:3,estimatedUsd:0.125},
   diagnostics:{searchCalls:3,completedSearchCalls:2},providerReportedSourceRefs:{consulted:['https://private.invalid/'],cited:[]},
   metrics:{plannedDates:['private-date'],scheduledVisits:5,lodgingNights:3,mainTransportSegments:4},
   projected:{issues:[{subjectId:'private-title'}],pending:[]},claims:{text:'private-text'}};
  const first=join(dir,runId+'.claim.json'),second=join(dir,runId+'.json');
  const save=()=>{writeFileSync(first,JSON.stringify(claim));writeFileSync(second,JSON.stringify(report))};
  return {dir,arg:code+'='+dir,first,second,claim,report,save};
 });
}
test('fixed five-row inventory exposes only recorded counts, no text or web or billing claims',t=>{
 const fixturesByRun=fixtures(t);
 for(const item of fixturesByRun)item.save();
 const paths=fixturesByRun.flatMap(item=>[item.first,item.second]);
 const snapshot=()=>paths.map(p=>readFileSync(p,'utf8')),before=snapshot();
 const result=spawnSync(process.execPath,[cli,...fixturesByRun.map(item=>item.arg)],{encoding:'utf8'});
 assert.equal(result.status,0);
 assert.equal(result.stderr,'');
 assert.doesNotMatch(result.stdout,/private|req_|https:|Sentinel|a{32}|20270122/);
 const output=JSON.parse(result.stdout);
 assert.equal(output.cases.length,5);
 assert.equal(output.providerCallsBySummary,0);
 assert.equal(output.providerExecutionVerified,false);
 assert.equal(output.webStepsVerified,false);
 assert.equal(output.billedUsd,null);
 assert.equal(output.estimatedTotalUsd,0.625);
 const [row]=output.cases;
 assert.equal(row.runnerElapsedMs,4321);
 assert.equal(row.completedSearchCalls,2);
 assert.equal(row.consulted,1);
 assert.equal(row.cited,0);
 assert.equal(row.visits,5);
 assert.equal(row.issues,1);
 assert.deepEqual(snapshot(),before);
 assert.equal(readdirSync(fixturesByRun[0].dir).length,10);
});
test('unknown usage, rehearsal and failed response never create a five-run cost',t=>{
 const items=fixtures(t),[a,b,c]=items;
 for(const item of items)item.save();
 const read=()=>summarizeCalibrations(items.map(item=>item.arg));
 a.report.usage.estimatedUsd=null;
 a.save();
 assert.equal(read().estimatedTotalUsd,null);
 a.report.usage.estimatedUsd=0;
 a.save();
 assert.equal(read().estimatedTotalUsd,0.5);
 b.claim.transport=b.report.transport='injected_test';
 b.claim.approvalRef=b.report.approvalRef='test';
 b.save();
 assert.equal(read().estimatedTotalUsd,null);
 assert.equal(read().cases[1].estimatedUsd,null);
 Object.assign(c.report,{status:'failed_or_unknown',providerExecution:'unknown'});
 writeFileSync(c.second,JSON.stringify({...c.report,transportDiagnostic:{outcome:'headers_timeout'}}));
 const row=read().cases[2];
 assert.equal(row.state,'failed_or_unknown');
 assert.equal(row.outcome,'headers_timeout');
 assert.equal(Object.hasOwn(row,'estimatedUsd'),false);
});
test('missing, orphaned, interrupted and mismatched artifacts stay distinct and never imply readiness',t=>{
 const [a,b,c,d]=fixtures(t);
 writeFileSync(a.first,JSON.stringify(a.claim));
 writeFileSync(b.second,JSON.stringify(b.report));
 c.report.requestFingerprint=d.claim.requestFingerprint;
 c.save();
 const result=summarizeCalibrations([a.arg,b.arg,c.arg,d.arg]);
 assert.deepEqual(result.cases.map(row=>row.state),['claim_only','orphan_report','invalid_or_changed','no_files','not_supplied']);
 assert.equal(result.estimatedTotalUsd,null);
});
test('bad inputs and unsafe files do not leak filenames, artifacts, diagnostics or approval references',t=>{
 const [a,b,c,d,e]=fixtures(t);
 a.save();
 symlinkSync(a.first,b.first);
 linkSync(a.second,c.second);
 d.report.transportDiagnostic.outcome='private-token';
 d.save();
 e.report.diagnostics.completedSearchCalls=4;
 e.save();
 const view=summarizeCalibrations([a.arg,b.arg,c.arg,d.arg,e.arg]);
 assert.deepEqual(view.cases.map(row=>row.state),['invalid_or_changed','invalid_or_changed','invalid_or_changed','review_needed','invalid_or_changed']);
 assert.equal(view.cases[3].outcome,null);
 assert.throws(()=>summarizeCalibrations([d.arg,d.arg]));
 const child=spawnSync(process.execPath,[cli,'CAL03='+d.dir],{encoding:'utf8'});
 assert.equal(child.status,1);
 assert.equal(child.stdout,'');
 assert.equal(child.stderr.trim(),'CALIBRATION_SUMMARY_INPUT_INVALID');
});
