import {createWholePilotReviewServer} from '../server/reference-whole-pilot-review-http.mjs';
import {reviewDisplay} from '../server/reference-whole-pilot-review-display.mjs';
import {SESSION_MAX_MS} from '../server/account-sessions.mjs';
import {validateAgainst} from './helpers/contract-schema.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {chmodSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {APPROVED_WHOLE_PILOT_RUN,runApprovedWholePilot,wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
import {wholeReferencePilotCase,wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {createWholeReferenceOperatorServer} from '../server/reference-whole-device-fixture.mjs';
import {createWholePilotWebAccess,WHOLE_PILOT_WEB_OWNER} from '../server/reference-whole-pilot-web-access.mjs';
import {SECOND_ID,SECOND_RUN} from '../server/reference-whole-pilot-selection.mjs';
import {referenceWholeTaskDefinition} from '../server/reference-whole-task-definition.mjs';
import {createWholePilotReviewAccess} from '../server/reference-whole-pilot-review-access.mjs';
import {auditWholeReferencePilot,replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
import {runWholeReferenceAcceptance} from '../scripts/research-whole-reference-acceptance.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const model='sample-model',runId=APPROVED_WHOLE_PILOT_RUN,env={RIHLA_PLAN_MODEL:model};
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
const proposal=['origin','bookingStatus','protectedBookingId'];
function rawClaims(value){
 if(Array.isArray(value))return value.map(item=>rawClaims(item));
 if(value===null||typeof value!=='object')return value;
 if(Object.hasOwn(value,'verification'))return {basis:value.basis,citations:[]};
 return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='fetchedAt').map(([key,item])=>[key,rawClaims(item)]));
}
function value(){
 const source=structuredClone(sample.draft.journey);
 const journey=omit(source,['version','startDate','endDate','travelers','referencePlan','bookingExecuted']);
 journey.travelSegments=journey.travelSegments.map(segment=>omit(segment,proposal));
 journey.lodging=journey.lodging.map(group=>({...omit(group,['selection']),
  options:group.options.map(item=>omit(item,[...proposal,'sourceIds']))}));
 const days=source.referencePlan.days.map(day=>({...day,visits:day.visits.map(item=>omit(item,['readiness'])),
  legs:day.legs.map(item=>omit(item,['cost','costEvidence','alternatives']))}));
 return rawClaims({schemaVersion:3,result:'plan',days,question:null,journey});
}
function raw(claims=value()){
 return {status:'completed',model,output:[{type:'web_search_call',status:'completed'},
  {type:'message',content:[{type:'output_text',text:JSON.stringify(claims)}]}]};
}
function capture(claims=value(),config=env){
 const {plan,requestFingerprint,approvedRunId}=wholePilotPreflight(config);
 const claim={runId:approvedRunId,caseId:plan.caseId,identity:plan.identity,model:plan.model,settings:plan.settings,requestFingerprint,
  transport:'injected_test',status:'started',providerExecution:'unknown'};
 const measured=wholeReferencePilotReport({identity:plan.identity,raw:raw(claims)},{env:config});
 return {claim,report:{...claim,status:'reported',...measured,providerExecution:'response_returned'}};
}
const replay=({claim,report})=>replayWholeReferencePilot(JSON.stringify(claim),JSON.stringify(report));
const audit=({claim,report},config=env)=>auditWholeReferencePilot(JSON.stringify(claim),JSON.stringify(report),{env:config});
const digest=text=>createHash('sha256').update(text).digest('hex');
const cli=fileURLToPath(new URL('../scripts/research-whole-reference-acceptance.mjs',import.meta.url));
// Node 22 emits SQLite experimental warnings. Test the CLI's own streams.
const invokeConfigured=(directory,config,...args)=>spawnSync(process.execPath,['--no-warnings',cli,...args],{
 encoding:'utf8',env:{...process.env,RIHLA_WHOLE_PILOT_RUN:runId,...config,RIHLA_REFERENCE_PILOT_DIR:directory??''}
});
const invoke=(directory,...args)=>invokeConfigured(directory,env,...args);
function expectRejected(result,code){
 assert.equal(result.status,1);
 assert.equal(result.stderr.trim(),code);
 assert.equal(result.stdout,'');
}
test('actual operator artifacts from a metered injected run replay the same journey without another provider call',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-replay-')),config={...env,RIHLA_REFERENCE_PILOT:'1',
  OPENAI_API_KEY:'synthetic-only',RIHLA_OPENAI_DAILY_LIMIT:'2',RIHLA_REFERENCE_PILOT_DIR:dir,RIHLA_USAGE_DB:join(dir,'usage.sqlite')};
 const ledger=openUsageLedger(config.RIHLA_USAGE_DB);
 t.after(()=>{ledger.close();rmSync(dir,{recursive:true,force:true})});
 let calls=0;
 const report=await runApprovedWholePilot(runId,{env:config,ledger,fetcher:async()=>{
  calls++;return {ok:true,json:async()=>raw()};
 }});
 const claimText=readFileSync(join(dir,runId+'.claim.json'),'utf8'),reportText=readFileSync(join(dir,runId+'.json'),'utf8');
 const output=replayWholeReferencePilot(claimText,reportText);
 assert.equal(output.result,'conditional_draft');
 assert.deepEqual(output.projection,report.projected);
 assert.deepEqual(output.metrics,report.metrics);
 assert.deepEqual(output.projection.journey,sample.draft.journey);
 assert.equal(output.claimSha256,digest(claimText));
 assert.equal(output.reportSha256,digest(reportText));
 assert.equal(output.recordedTransport,'injected_test');
 assert.equal(output.recordedSearchObserved,true);
 assert.equal(output.networkExecuted,false);
 assert.equal(output.providerExecutionVerified,false);
 assert.equal(output.bookingExecuted,false);
 const accepted=runWholeReferenceAcceptance(claimText,reportText);
 assert.equal(accepted.claimSha256,output.claimSha256);
 assert.equal(accepted.reportSha256,output.reportSha256);
 assert.equal(accepted.providerCalls,0);
 assert.equal(accepted.providerExecutionVerified,false);
 assert.equal(accepted.bookingExecuted,false);
 assert.equal(accepted.independentReview,'pending');
 assert.deepEqual(accepted.acceptance,{
  status:'passed',fixtureTime:'2026-12-18T12:00:00Z',reopenCount:2,sameJourney:true,sameView:true,
  repeatedApprovalSameReceipt:true,records:{attempts:1,drafts:0,trips:1},
  days:4,renderedVisits:output.metrics.scheduledVisits,renderedJourneyRows:6
 });
 const invoked=invoke(dir);
 assert.equal(invoked.status,0,'offline acceptance CLI should exit successfully');
 assert.deepEqual(JSON.parse(invoked.stdout),accepted,'CLI should reproduce the accepted report');
 expectRejected(invoke(dir,join(dir,runId+'.claim.json'),join(dir,runId+'.json')),'REFERENCE_WHOLE_ACCEPTANCE_USAGE');
 const audited=invoke(dir,'--diagnostics-only');
 assert.equal(audited.status,0,audited.stderr);
 const diagnostic=JSON.parse(audited.stdout);
 assert.equal(diagnostic.projectionMatches,true);
 assert.equal(diagnostic.metricsMatch,true);
 assert.equal(diagnostic.currentResult,'conditional_draft');
 assert.equal(diagnostic.eligibleForSave,false);
 assert.equal(diagnostic.auditOnly,true);
 assert.equal(diagnostic.providerCalls,0);
 assert.equal(readFileSync(join(dir,runId+'.claim.json'),'utf8'),claimText);
 assert.equal(readFileSync(join(dir,runId+'.json'),'utf8'),reportText);
 assert.equal(calls,1);
 assert.equal(ledger.status(config).providers.find(row=>row.provider==='openai').attempts,1);
});
test('wrong case, run, request fingerprint, task, model, or transport is not replayed',()=>{
 const variants=[
  x=>{x.claim.runId='different'},x=>{x.report.caseId='different'},
  x=>{x.claim.requestFingerprint='0'.repeat(64);x.report.requestFingerprint=x.claim.requestFingerprint},
  x=>{x.report.identity.fingerprint='different'},x=>{x.report.requestedModel='different'},
  x=>{x.report.transport='configured_provider'},x=>{x.report.expectedIdentity.version=1},x=>{x.claim.settings.max_tool_calls=1}
 ];
 for(const change of variants){
  const pair=capture();change(pair);
  assert.throws(()=>replay(pair),{code:'REFERENCE_WHOLE_REPLAY_INVALID'});
  assert.throws(()=>audit(pair),{code:'REFERENCE_WHOLE_REPLAY_INVALID'});
 }
});
test('a modified stored view or metrics cannot override the current schema projection',()=>{
 const variants=[
  x=>{x.report.projected.journey.bookingExecuted=true},
  x=>{x.report.projected.journey.stops[0].city='different'},
  x=>{x.report.metrics.scheduledVisits=900},
  x=>{x.report.claims.journey.origin.city='different'}
 ];
 for(const change of variants){
  const pair=capture();change(pair);
  assert.throws(()=>replay(pair),{code:'REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH'});
 }
});
test('questions and review-needed plans stay questions or candidates, never an approved journey',()=>{
 const reason=referenceWholeTaskDefinition().format.schema.properties.question.anyOf[0].properties.reason.enum[0];
 const question={schemaVersion:3,result:'needs_input',days:[],journey:null,question:{question:'سؤال اصطناعي',reason}};
 const q=replay(capture(question));
 assert.equal(q.result,'needs_input');
 assert.equal(q.metrics,null);
 assert.equal(Object.hasOwn(q.projection,'journey'),false);
 const bad=value();bad.journey.origin.city='different';
 const review=replay(capture(bad));
 assert.equal(review.result,'review_needed');
 assert.equal(Object.hasOwn(review.projection,'journey'),false);
 assert.ok(review.projection.issues.some(issue=>issue.code==='WHOLE_ORIGIN_CONTEXT_REVIEW'));
 assert.equal(review.bookingExecuted,false);
});
test('interrupted, unreadable and invalid reports do not yield a substitute itinerary or replay authority',()=>{
 const pair=capture();
 pair.report.status='failed_or_unknown';
 assert.throws(()=>replay(pair),{code:'REFERENCE_WHOLE_REPLAY_NOT_AVAILABLE'});
 assert.throws(()=>audit(pair),{code:'REFERENCE_WHOLE_REPLAY_NOT_AVAILABLE'});
 const unreadable=capture();
 unreadable.report.result='unreadable';unreadable.report.claims=null;
 assert.throws(()=>replay(unreadable),{code:'REFERENCE_WHOLE_REPLAY_NOT_AVAILABLE'});
 assert.throws(()=>audit(unreadable),{code:'REFERENCE_WHOLE_REPLAY_NOT_AVAILABLE'});
 assert.throws(()=>replayWholeReferencePilot('{}','not JSON'),{code:'REFERENCE_WHOLE_REPLAY_INVALID'});
});
test('matching provider-labelled files remain unverified claims, never proof of a live call',()=>{
 const pair=capture();
 pair.claim.transport='configured_provider';pair.report.transport='configured_provider';
 const result=replay(pair);
 assert.equal(result.recordedTransport,'configured_provider');
 assert.equal(result.providerExecutionVerified,false);
 assert.equal(result.networkExecuted,false);
 assert.equal(result.independentReview,'pending');
 assert.equal(result.bookingExecuted,false);
});

test('diagnostics-only mode compares a differing recorded projection without accepting it',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-diagnostics-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const config={RIHLA_PLAN_MODEL:'gpt-6.2-sol',RIHLA_WHOLE_PILOT_RUN:SECOND_RUN};
 const overnight=value(),{journey,days}=overnight,flight=journey.travelSegments.at(-1),day=days.at(-1);
 journey.stops.at(-1).departureDate='2026-12-24';
 Object.assign(flight,{departAt:'2026-12-24T22:00:00+01:00',arriveAt:'2026-12-25T06:00:00+03:00',durationMinutes:360});
 journey.lodging.pop();journey.dayBindings.at(-2).lodgingGroupId=null;
 journey.dayBindings.at(-1).stopId='origin';
 Object.assign(day,{city:journey.origin.city,zone:journey.origin.zone,start:360,end:720,
  startPlace:structuredClone(flight.toPlace),endPlace:structuredClone(flight.toPlace),visits:[],legs:[],preliminaryOptions:[]});
 const pair=capture(overnight,config);
 const current=pair.report.projected;
 // Simulated old projection, NOT confirmation of historic provider output.
 pair.report.result='review_needed';
 pair.report.projected={status:'review_needed',candidate:current.journey,
  issues:[{code:'WHOLE_DAY_BINDING_INVALID',dayId:'d4',subjectId:null}],pending:current.pending};
 const claimText=JSON.stringify(pair.claim),reportText=JSON.stringify(pair.report);
 writeFileSync(join(dir,SECOND_RUN+'.claim.json'),claimText,{mode:0o600});
 writeFileSync(join(dir,SECOND_RUN+'.json'),reportText,{mode:0o600});
 assert.throws(()=>replayWholeReferencePilot(claimText,reportText,{env:config}),{code:'REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH'});
 const result=audit(pair,config);
 assert.equal(result.recordedResult,'review_needed');
 assert.equal(result.currentResult,'conditional_draft');
 assert.equal(result.resultMatches,false);
 assert.equal(result.projectionMatches,false);
 assert.equal(result.metricsMatch,true);
 assert.deepEqual(result.issues,[]);
 assert.deepEqual(result.pending,current.pending);
 assert.equal(result.claimSha256,digest(claimText));
 assert.equal(result.reportSha256,digest(reportText));
 assert.equal(result.eligibleForSave,false);
 assert.equal(result.providerExecutionVerified,false);
 assert.equal(result.bookingExecuted,false);
 for(const field of ['projection','claims','journey','candidate','metrics','acceptance'])assert.equal(Object.hasOwn(result,field),false);
 const invocation=invokeConfigured(dir,config,'--diagnostics-only');
 assert.equal(invocation.status,0,invocation.stderr);
 assert.deepEqual(JSON.parse(invocation.stdout),result);
 const web=createWholePilotWebAccess({env:{...config,RIHLA_REFERENCE_PILOT_DIR:dir},
  ownerId:WHOLE_PILOT_WEB_OWNER,authorize:()=>true,fetcher:async()=>{throw new Error('must not dispatch')}});
 const input=wholeReferencePilotCase(config).input;
 assert.equal(web.recover(input.requestId).status,'unknown_outcome');
 assert.equal((await web.start(input)).status,'unknown_outcome');
 assert.equal(readFileSync(join(dir,SECOND_RUN+'.claim.json'),'utf8'),claimText);
 assert.equal(readFileSync(join(dir,SECOND_RUN+'.json'),'utf8'),reportText);
});
test('diagnostics-only mode preserves current issues, missing legs and rejects invalid claims',()=>{
 const bad=value();
 bad.journey.origin.city='different';
 bad.days[0].legs.pop();
 const result=audit(capture(bad));
 assert.equal(result.currentResult,'review_needed');
 assert.ok(result.issues.some(issue=>issue.code==='WHOLE_ORIGIN_CONTEXT_REVIEW'));
 assert.ok(result.pending.some(issue=>issue.code==='LEG_MISSING'&&issue.dayId==='d1'));
 const unreadable=capture();
 unreadable.report.claims.schemaVersion=999;
 assert.throws(()=>audit(unreadable),{code:'REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH'});
});

const accept=({claim,report})=>runWholeReferenceAcceptance(JSON.stringify(claim),JSON.stringify(report));
test('offline acceptance does not save questions, review candidates or changed reports',()=>{
 const reason=referenceWholeTaskDefinition().format.schema.properties.question.anyOf[0].properties.reason.enum[0];
 const question={schemaVersion:3,result:'needs_input',days:[],journey:null,question:{question:'سؤال اصطناعي',reason}};
 assert.deepEqual(accept(capture(question)).acceptance,{status:'not_saved',reason:'needs_input'});
 const bad=value();bad.journey.origin.city='different';
 assert.deepEqual(accept(capture(bad)).acceptance,{status:'not_saved',reason:'review_needed'});
 const tampered=capture();tampered.report.metrics.scheduledVisits=900;
 assert.throws(()=>accept(tampered),{code:'REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH'});
});
test('offline acceptance requires the benchmark city order, not only city presence',()=>{
 const changed=value(),cities={Madrid:'Sevilla',Sevilla:'Madrid'};
 for(const stop of changed.journey.stops)stop.city=cities[stop.city];
 for(const day of changed.days)day.city=cities[day.city];
 const pair=capture(changed);
 assert.equal(pair.report.result,'conditional_draft');
 assert.equal(pair.report.metrics.expectedCityLabelsMatched,true);
 assert.deepEqual(accept(pair).acceptance,{status:'not_saved',reason:'pilot_context_review'});
});

test('operator CLI requires its absolute configured directory and never accepts arbitrary path arguments',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-acceptance-path-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 expectRejected(invoke(undefined),'REFERENCE_WHOLE_ACCEPTANCE_DIRECTORY_REQUIRED');
 expectRejected(invoke('relative'),'REFERENCE_WHOLE_ACCEPTANCE_DIRECTORY_REQUIRED');
 expectRejected(invoke(dir,'/etc/passwd'),'REFERENCE_WHOLE_ACCEPTANCE_USAGE');
 expectRejected(invoke(dir,'--diagnostics-only','/etc/passwd'),'REFERENCE_WHOLE_ACCEPTANCE_USAGE');
 expectRejected(invoke('relative','--diagnostics-only'),'REFERENCE_WHOLE_ACCEPTANCE_DIRECTORY_REQUIRED');
 chmodSync(dir,0o777);
 expectRejected(invoke(dir),'REFERENCE_WHOLE_ACCEPTANCE_DIRECTORY_REQUIRED');
});
test('operator CLI rejects symlinks, hardlinks and directories at either fixed artifact name',t=>{
 const root=mkdtempSync(join(tmpdir(),'rihla-acceptance-artifacts-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const dir=join(root,'pilot'),outside=join(root,'outside.json');
 mkdirSync(dir,{mode:0o700});
 const pair=capture();
 writeFileSync(outside,JSON.stringify(pair.claim));
 const names=[runId+'.claim.json',runId+'.json'];
 for(const [index,name] of names.entries()){
  const path=join(dir,name),other=join(dir,names[1-index]);
  writeFileSync(other,JSON.stringify(index===0?pair.report:pair.claim),{mode:0o600});
  for(const create of [()=>symlinkSync(outside,path),()=>linkSync(outside,path),()=>mkdirSync(path)]){
   create();
   expectRejected(invoke(dir),'REFERENCE_WHOLE_ACCEPTANCE_ARTIFACT_INVALID');
   expectRejected(invoke(dir,'--diagnostics-only'),'REFERENCE_WHOLE_ACCEPTANCE_ARTIFACT_INVALID');
   rmSync(path,{recursive:true});
  }
  rmSync(other);
 }
});

function webHarness(t,fetcher,overrides={}){
 const dir=mkdtempSync(join(tmpdir(),'rihla-pilot-web-'));
 const config={...env,RIHLA_REFERENCE_PILOT:'1',OPENAI_API_KEY:'synthetic-only',
  RIHLA_OPENAI_DAILY_LIMIT:'2',RIHLA_REFERENCE_PILOT_DIR:dir,RIHLA_USAGE_DB:join(dir,'usage.sqlite'),...overrides};
 const ledger=openUsageLedger(config.RIHLA_USAGE_DB);
 t.after(()=>{ledger.close();rmSync(dir,{recursive:true,force:true})});
 let allowed=true;
 const options={env:config,ownerId:WHOLE_PILOT_WEB_OWNER,authorize:owner=>owner===WHOLE_PILOT_WEB_OWNER&&allowed,
  fetcher,ledger};
 return {config,dir,ledger,access:()=>createWholePilotWebAccess(options),
  revoke:()=>{allowed=false},allow:()=>{allowed=true}};
}
const pilotInput=()=>structuredClone(wholeReferencePilotCase().input);
test('web adapter checks the dedicated owner, exact authorized scenario and configured environment before dispatch',async t=>{
 let calls=0;
 const h=webHarness(t,async()=>{calls++;throw new Error('must not call')},{OPENAI_API_KEY:''});
 const web=h.access(),input=pilotInput();
 assert.throws(()=>createWholePilotWebAccess({env:h.config,ownerId:'other',authorize:()=>true}),{code:'PILOT_WEB_OPERATOR_REQUIRED'});
 h.revoke();
 assert.throws(()=>web.recover(input.requestId),{code:'PILOT_WEB_OPERATOR_REQUIRED'});
 await assert.rejects(web.start(input),{code:'PILOT_WEB_OPERATOR_REQUIRED'});
 h.allow();
 assert.throws(()=>web.recover('00000000-0000-4000-8000-000000000000'),{code:'PILOT_WEB_CONTEXT_MISMATCH'});
 for(const changed of [{...input,origin:'Jeddah'},{...input,travelers:{adults:2,children:0}},
  {...input,destinationCountry:'Spain'},{...input,planning:{basePlace:'Hotel'}},
  {...input,requestId:'00000000-0000-4000-8000-000000000000'}]){
  await assert.rejects(web.start(changed),{code:'PILOT_WEB_CONTEXT_MISMATCH'});
 }
 assert.equal(web.recover(input.requestId).status,'unavailable');
 assert.equal((await web.start(input)).status,'unavailable');
 assert.equal(calls,0);
});
test('web adapter hands off the same metered report, waits during a concurrent start and reads without redispatch after restart',async t=>{
 let calls=0,release,started;
 const waiting=new Promise(resolve=>{release=resolve}),entered=new Promise(resolve=>{started=resolve});
 const h=webHarness(t,async()=>{
  calls++;started();await waiting;return {ok:true,json:async()=>raw()};
 });
 const web=h.access(),input=pilotInput();
 assert.equal(web.recover(input.requestId).status,'ready');
 const first=web.start(input);
 await entered;
 try{
  assert.equal(web.recover(input.requestId).status,'running');
  assert.equal((await web.start(input)).status,'running');
  // Even an independent instance sees the durable claim and cannot dispatch.
  assert.equal((await h.access().start(input)).status,'unknown_outcome');
  assert.equal(calls,1);
 }finally{release()}
 const fresh=await first;
 assert.equal(fresh.status,'conditional_draft');
 assert.equal(fresh.source,'new_response');
 assert.equal(fresh.dispatchAttempted,true);
 assert.equal(fresh.recordedTransport,'injected_test');
 assert.equal(fresh.providerExecutionVerified,false);
 assert.deepEqual(fresh.projection.journey,sample.draft.journey);
 assert.equal(fresh.claimSha256,digest(readFileSync(join(h.dir,runId+'.claim.json'),'utf8')));
 assert.equal(fresh.reportSha256,digest(readFileSync(join(h.dir,runId+'.json'),'utf8')));
 const reopened=h.access();
 const recovered=reopened.recover(input.requestId);
 assert.equal(recovered.source,'recorded_report');
 assert.equal(recovered.dispatchAttempted,false);
 assert.deepEqual(recovered.projection,fresh.projection);
 assert.deepEqual(await reopened.start(input),recovered);
 assert.equal(calls,1);
 assert.equal(h.ledger.status(h.config).providers.find(row=>row.provider==='openai').attempts,1);
});
test('web adapter reads claim-only, malformed, orphaned and subsequently completed reports without another dispatch',async t=>{
 let calls=0;
 const h=webHarness(t,async()=>{calls++;throw new Error('must not call')});
 const web=h.access(),input=pilotInput(),pair=capture();
 const reportPath=join(h.dir,runId+'.json'),claimPath=join(h.dir,runId+'.claim.json');
 writeFileSync(reportPath,JSON.stringify(pair.report));
 assert.equal((await web.start(input)).status,'unknown_outcome');
 rmSync(reportPath);
 writeFileSync(claimPath,JSON.stringify(pair.claim));
 assert.equal((await web.start(input)).status,'unknown_outcome');
 writeFileSync(reportPath,'incomplete');
 assert.equal(web.recover(input.requestId).status,'unknown_outcome');
 writeFileSync(reportPath,JSON.stringify(pair.report));
 const stored=await web.start(input);
 assert.equal(stored.status,'conditional_draft');
 assert.equal(stored.source,'recorded_report');
 assert.equal(stored.dispatchAttempted,false);
 assert.equal(calls,0);
});
test('web adapter does not publish a benchmark mismatch or retry a failed provider response',async t=>{
 let calls=0;
 const changed=value(),cities={Madrid:'Sevilla',Sevilla:'Madrid'};
 for(const stop of changed.journey.stops)stop.city=cities[stop.city];
 for(const day of changed.days)day.city=cities[day.city];
 const h=webHarness(t,async()=>{calls++;return {ok:true,json:async()=>raw(changed)}});
 const web=h.access(),input=pilotInput(),result=await web.start(input);
 assert.equal(result.status,'review_needed');assert.equal(result.reason,'pilot_context_review');
 assert.equal(Object.hasOwn(result,'projection'),false);
 assert.equal((await web.start(input)).reason,'pilot_context_review');
 assert.equal(calls,1);
 const failed=webHarness(t,async()=>{throw new Error('network uncertainty')});
 const other=failed.access();
 assert.equal((await other.start(input)).status,'unknown_outcome');
 assert.equal((await failed.access().start(input)).status,'unknown_outcome');
 assert.equal(failed.ledger.status(failed.config).providers.find(row=>row.provider==='openai').attempts,1);
});
async function recordedFailure(h,calls,expected){
 const input=pilotInput(),web=h.access();
 assert.equal((await web.start(input)).status,'unknown_outcome');
 const path=join(h.dir,runId+'.json'),saved=readFileSync(path,'utf8'),report=JSON.parse(saved);
 assert.equal(report.status,'failed_or_unknown');
 assert.deepEqual(report.transportDiagnostic,expected);
 // Neither recover nor a duplicate start on a new adapter can dispatch.
 const restarted=h.access();
 assert.equal(restarted.recover(input.requestId).status,'unknown_outcome');
 assert.equal((await restarted.start(input)).status,'unknown_outcome');
 assert.equal(readFileSync(path,'utf8'),saved);
 assert.equal(calls(),1);
 assert.equal(h.ledger.status(h.config).providers.find(row=>row.provider==='openai').attempts,1);
 return report;
}
test('local pilot deadline is distinguished from a failed provider response and does not re-dispatch',async t=>{
 const controller=new AbortController();
 t.mock.method(AbortSignal,'timeout',()=>controller.signal);
 let calls=0;
 const h=webHarness(t,async(_url,{signal})=>{
  calls++;
  controller.abort(new DOMException('synthetic deadline','TimeoutError'));
  signal.throwIfAborted();
 });
 await recordedFailure(h,()=>calls,{outcome:'rihla_timeout',providerRequestId:null,httpStatus:null});
});
test('HTTP 429 and 504 are provider responses not local deadlines and preserve OpenAI request IDs',async t=>{
 for(const status of [429,504]){
  let calls=0;
  const h=webHarness(t,async()=>{
   calls++;
   return new Response('SYNTHETIC_PRIVATE_ERROR_BODY',{status,headers:{'x-request-id':'req_synthetic_'+status}});
  });
  const report=await recordedFailure(h,()=>calls,{outcome:'provider_http_error',providerRequestId:'req_synthetic_'+status,httpStatus:status});
  assert.equal(report.errorCode,'PROVIDER_ERROR');
  assert.doesNotMatch(JSON.stringify(report),/SYNTHETIC_PRIVATE_ERROR_BODY|synthetic-only/);
 }
});
test('timeout while reading the body retains provider request ID from received headers',async t=>{
 const controller=new AbortController();
 t.mock.method(AbortSignal,'timeout',()=>controller.signal);
 let calls=0;
 const h=webHarness(t,async(_url,{signal})=>{
  calls++;
  return {ok:true,status:200,headers:new Headers({'x-request-id':'req_headers_arrived'}),json:async()=>{
   controller.abort(new DOMException('synthetic deadline','TimeoutError'));
   signal.throwIfAborted();
  }};
 });
 await recordedFailure(h,()=>calls,{outcome:'rihla_timeout',providerRequestId:'req_headers_arrived',httpStatus:200});
});
test('unrelated transport error is uncertain, not a local deadline, and never repeated',async t=>{
 let calls=0;
 const h=webHarness(t,async()=>{calls++;throw new Error('SYNTHETIC_PRIVATE_EXCEPTION')});
 const report=await recordedFailure(h,()=>calls,{outcome:'transport_error',providerRequestId:null,httpStatus:null});
 assert.equal(report.errorCode,'PROVIDER_UNAVAILABLE');
 assert.doesNotMatch(JSON.stringify(report),/SYNTHETIC_PRIVATE_EXCEPTION/);
});
test('invalid JSON retains only valid request ID metadata and does not re-dispatch',async t=>{
 for(const id of ['req_malformed_response','sk-synthetic-secret','req_'+ 'x'.repeat(129)]){
  let calls=0;
  const h=webHarness(t,async()=>{
   calls++;
   return new Response('not json',{status:200,headers:{'x-request-id':id}});
  });
  await recordedFailure(h,()=>calls,{outcome:'response_read_error',providerRequestId:id==='req_malformed_response'?id:null,httpStatus:200});
 }
});
test('successful read records only a request ID, not arbitrary headers or provider execution proof',async t=>{
 let calls=0;
 const h=webHarness(t,async()=>{
  calls++;
  return new Response(JSON.stringify(raw()),{status:200,headers:{'x-request-id':'req_successful','x-private-header':'SYNTHETIC_PRIVATE_HEADER'}});
 });
 const input=pilotInput(),fresh=await h.access().start(input);
 assert.equal(fresh.status,'conditional_draft');
 const saved=readFileSync(join(h.dir,runId+'.json'),'utf8');
 assert.deepEqual(JSON.parse(saved).transportDiagnostic,{outcome:'response_received',providerRequestId:'req_successful',httpStatus:200});
 assert.doesNotMatch(saved,/SYNTHETIC_PRIVATE_HEADER/);
 const reopened=h.access().recover(input.requestId);
 assert.equal(reopened.status,'conditional_draft');
 assert.equal(reopened.providerExecutionVerified,false);
 assert.equal(Object.hasOwn(reopened,'transportDiagnostic'),false);
 assert.equal(calls,1);
 assert.equal(h.ledger.status(h.config).providers.find(row=>row.provider==='openai').attempts,1);
});
test('web adapter checks authorization again after a response and recovers only for an authorized operator',async t=>{
 let calls=0,release,started;
 const entered=new Promise(resolve=>{started=resolve}),waiting=new Promise(resolve=>{release=resolve});
 const h=webHarness(t,async()=>{calls++;started();await waiting;return {ok:true,json:async()=>raw()}});
 const web=h.access(),input=pilotInput(),first=web.start(input);
 await entered;
 h.revoke();release();
 await assert.rejects(first,{code:'PILOT_WEB_OPERATOR_REQUIRED'});
 assert.throws(()=>web.recover(input.requestId),{code:'PILOT_WEB_OPERATOR_REQUIRED'});
 h.allow();
 const recovered=await h.access().start(input);
 assert.equal(recovered.source,'recorded_report');assert.equal(recovered.status,'conditional_draft');assert.equal(calls,1);
});

// Same authenticated HTTP routes and SQLite ownership ledger as the web
// fixture, but the only model transport is the approved pilot adapter.
test('operator loopback publishes the fixed pilot response once, saves and recovers it under its session',async t=>{
 let calls=0;
 const h=webHarness(t,async()=>{throw new Error('unused test transport')});
 const host=createWholeReferenceOperatorServer({env:h.config,ledger:h.ledger,
  fetcher:async()=>{calls++;return {ok:true,json:async()=>raw()}}});
 t.after(()=>host.close());
 const base=await host.listen(),[owner]=host.accounts,id=pilotInput().requestId;
 const headers={Authorization:'Bearer '+owner.token,'Content-Type':'application/json'};
 const get=async(path,input,auth=headers)=>{
  const r=await fetch(base+path,{headers:auth,...(input===undefined?{}:{method:'POST',body:JSON.stringify(input)})});
  return {status:r.status,body:await r.json()};
 };
 const healthResponse=await get('/health',undefined,{});
 assert.equal(healthResponse.body.providerResponses,'operator-pilot-test');
 assert.equal(healthResponse.body.openaiConfigured,false);
 assert.equal(host.accounts.length,1);
 assert.equal(owner.id,WHOLE_PILOT_WEB_OWNER);
 assert.equal((await get('/itineraries/request-id',undefined,{})).status,401);
 assert.equal((await get('/itineraries/request-id')).body.requestId,id);
 const jobs='/itineraries/jobs',draftPath='/itineraries/'+id;
 assert.equal((await get(jobs+'/'+id)).status,404);
 assert.equal(calls,0);
 assert.equal((await get(jobs,{...pilotInput(),originCountry:'different'})).status,400);
 assert.equal((await get(jobs,{...pilotInput(),requestId:'00000000-0000-4000-8000-000000000000'})).status,400);
 assert.equal(calls,0);
 const input=pilotInput();delete input.originCountry;
 const accepted=await get(jobs,input);
 assert.equal(accepted.status,202);
 for(let i=0;i<100;i++){
  const s=await get(jobs+'/'+id);
  if(s.body.status==='draft_ready')break;
  assert.equal(s.body.status,'running');
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 const approval={saveMode:'planning',baseRevision:1,acceptTentativeActivities:true};
 assert.equal((await get(draftPath+'/approve',approval)).status,409);
 const preview=await get(draftPath);
 assert.equal(preview.status,200);
 assert.deepEqual(preview.body.journey,sample.draft.journey);
 const first=await get(draftPath+'/approve',approval);
 assert.equal(first.status,201);
 assert.deepEqual((await get(draftPath+'/approve',approval)).body,first.body);
 assert.deepEqual((await get('/trips/'+first.body.trip.id+'/model')).body.journey,preview.body.journey);
 assert.equal((await get('/me/trips')).body.trips.length,1);
 assert.equal((await get(jobs,input)).body.savedTripId,first.body.trip.id);
 assert.equal(calls,1);
 assert.deepEqual(host.inspectOwner(owner.id),{attempts:1,drafts:0,trips:1});
 const evidence=host.pilotEvidence();
 assert.equal(evidence.source,'new_response');
 assert.equal(evidence.recordedTransport,'injected_test');
 assert.equal(evidence.providerExecutionVerified,false);
 assert.equal(Object.hasOwn(evidence,'projection'),false);
 // Restarted temporary host can replay only the durable pilot report; no
 // second dispatch. It does not claim to retain the old temporary trip.
 const claimPath=join(h.dir,runId+'.claim.json'),reportPath=join(h.dir,runId+'.json');
 const claim=readFileSync(claimPath,'utf8'),report=readFileSync(reportPath,'utf8');
 await host.close();
 let now=Date.now();
 const again=createWholeReferenceOperatorServer({env:h.config,ledger:h.ledger,clock:()=>now,
  fetcher:async()=>{throw new Error('must never dispatch again')}});
 t.after(()=>again.close());
 const secondBase=await again.listen(),secondOwner=again.accounts[0];
 const secondHeaders={Authorization:'Bearer '+secondOwner.token,'Content-Type':'application/json'};
 const readAgain=async path=>{
  const r=await fetch(secondBase+path,{headers:secondHeaders});
  return {status:r.status,body:await r.json()};
 };
 const restored=await readAgain(jobs+'/'+id);
 assert.equal(restored.status,200);
 assert.equal(restored.body.status,'draft_ready');
 assert.notEqual(restored.body.draftTripId,first.body.trip.id);
 assert.deepEqual(await readAgain(jobs+'/'+id),restored);
 assert.deepEqual((await readAgain(draftPath)).body.journey,preview.body.journey);
 assert.equal((await readAgain('/me/trips')).body.trips.length,0);
 assert.deepEqual(again.inspectOwner(secondOwner.id),{attempts:1,drafts:1,trips:0});
 assert.equal(again.pilotEvidence()?.source,'recorded_report');
 assert.equal(again.pilotEvidence()?.dispatchAttempted,false);
 assert.equal(h.ledger.status(h.config).providers.find(row=>row.provider==='openai').attempts,1);
 // Expiry is not a reason to rematerialize a new draft in the same host.
 now=Date.parse(restored.body.expiresAt)+1;
 assert.deepEqual(await readAgain(jobs+'/'+id),{status:200,body:{requestId:id,status:'unavailable'}});
 assert.equal(readFileSync(claimPath,'utf8'),claim);
 assert.equal(readFileSync(reportPath,'utf8'),report);
 assert.equal(h.ledger.status(h.config).providers.find(row=>row.provider==='openai').attempts,1);
});

test('failed pilot is readable after host restart with GET only, even without provider configuration',async t=>{
 let calls=0;
 const h=webHarness(t,async()=>{throw new Error('unused transport')});
 const fetcher=async()=>{calls++;return new Response('synthetic failure',{status:504,headers:{'x-request-id':'req_synthetic_failure'}})};
 const host=createWholeReferenceOperatorServer({env:h.config,ledger:h.ledger,fetcher});
 t.after(()=>host.close());
 const base=await host.listen(),owner=host.accounts[0],id=pilotInput().requestId;
 const headers={Authorization:'Bearer '+owner.token,'Content-Type':'application/json'};
 const jobs='/itineraries/jobs',path=jobs+'/'+id;
 const started=await fetch(base+jobs,{method:'POST',headers,body:JSON.stringify(pilotInput())});
 assert.equal(started.status,202);
 await started.json();
 for(let i=0;i<100&&!host.pilotEvidence();i++)await new Promise(resolve=>setTimeout(resolve,10));
 const original=await fetch(base+path,{headers});
 assert.deepEqual(await original.json(),{requestId:id,status:'unknown_outcome'});
 const claimPath=join(h.dir,runId+'.claim.json'),reportPath=join(h.dir,runId+'.json');
 const claim=readFileSync(claimPath,'utf8'),report=readFileSync(reportPath,'utf8');
 assert.equal(JSON.parse(report).status,'failed_or_unknown');
 assert.equal(calls,1);
 const usage=h.ledger.status(h.config).providers.find(row=>row.provider==='openai').attempts;
 assert.equal(usage,1);
 await host.close();
 const restart=createWholeReferenceOperatorServer({env:{...h.config,OPENAI_API_KEY:'',RIHLA_REFERENCE_PILOT:'0'},ledger:h.ledger,
  fetcher:async()=>{calls++;throw new Error('must not dispatch')}});
 t.after(()=>restart.close());
 const again=await restart.listen(),newOwner=restart.accounts[0],newHeaders={Authorization:'Bearer '+newOwner.token};
 assert.equal((await fetch(again+path,{headers})).status,401);
 assert.equal((await fetch(again+jobs+'/00000000-0000-4000-8000-000000000000',{headers:newHeaders})).status,404);
 for(let i=0;i<2;i++){
  const r=await fetch(again+path,{headers:newHeaders});
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{requestId:id,status:'unknown_outcome'});
 }
 assert.deepEqual(restart.inspectOwner(newOwner.id),{attempts:0,drafts:0,trips:0});
 assert.equal(restart.pilotEvidence()?.dispatchAttempted,false);
 assert.equal(readFileSync(claimPath,'utf8'),claim);
 assert.equal(readFileSync(reportPath,'utf8'),report);
 assert.equal(h.ledger.status(h.config).providers.find(row=>row.provider==='openai').attempts,usage);
 assert.equal(calls,1);
});

test('persistent claim without a report is unknown via authenticated GET and is never submitted',async t=>{
 let calls=0;
 const h=webHarness(t,async()=>{calls++;throw new Error('must not dispatch')});
 const path=join(h.dir,runId+'.claim.json'),claim=JSON.stringify(capture().claim);
 writeFileSync(path,claim,{mode:0o600});
 const host=createWholeReferenceOperatorServer({env:h.config,ledger:h.ledger,
  fetcher:async()=>{calls++;throw new Error('must not dispatch')}});
 t.after(()=>host.close());
 const base=await host.listen(),owner=host.accounts[0],id=pilotInput().requestId;
 const r=await fetch(base+'/itineraries/jobs/'+id,{headers:{Authorization:'Bearer '+owner.token}});
 assert.equal(r.status,200);
 assert.deepEqual(await r.json(),{requestId:id,status:'unknown_outcome'});
 assert.deepEqual(host.inspectOwner(owner.id),{attempts:0,drafts:0,trips:0});
 assert.equal(readFileSync(path,'utf8'),claim);
 assert.throws(()=>readFileSync(join(h.dir,runId+'.json'),'utf8'),{code:'ENOENT'});
 assert.equal(calls,0);
 assert.equal(h.ledger.status(h.config).providers.find(row=>row.provider==='openai').attempts,0);
});

test('offline daily leg audit distinguishes excluded event links from retained invalid or unknown links',()=>{
 const claims=value(),day=claims.days[1];
 day.visits[0].kind='event';
 const invalid=claims.days[2].legs[0];
 invalid.fromId='unmatched-anchor';
 const unknown=claims.days[2].legs[1];
 unknown.durationMinutes=null;
 const pair=capture(claims),result=audit(pair);
 const events=result.dailyLegAudit[1],other=result.dailyLegAudit[2];
 assert.equal(events.claimed,day.legs.length);
 assert.equal(events.projected,0);
 assert.equal(events.excluded,day.legs.length);
 assert.equal(events.unmatchedProjected,0);
 assert.ok(events.legs.every(row=>row.retained===false&&row.exclusion==='UNVERIFIED_EVENT_ENDPOINT'));
 assert.equal(other.excluded,0);
 assert.equal(other.claimed,other.projected);
 assert.ok(other.legs.find(row=>row.legId===invalid.id).diagnostics.includes('LEG_ADJACENCY_REVIEW'));
 assert.ok(other.legs.find(row=>row.legId===unknown.id).diagnostics.includes('WHOLE_DAILY_TRANSPORT_UNKNOWN'));
 assert.ok(other.legs.every(row=>row.retained&&row.exclusion===null));
 assert.equal(JSON.stringify(result.dailyLegAudit).includes('unmatched-anchor'),false);
 assert.equal(JSON.stringify(result.dailyLegAudit).includes('departAt'),false);
 assert.equal(result.eligibleForSave,false);
 assert.equal(result.providerCalls,0);
 assert.equal(Object.hasOwn(replay(pair),'dailyLegAudit'),false);
});

test('offline leg audit recognizes normalized boundary aliases and duplicate occurrences without inventing exclusions',()=>{
 const claims=value(),day=claims.days[1];
 day.legs[0].fromId='start';
 day.legs[1].toId='end';
 const normalized=audit(capture(claims)).dailyLegAudit[1];
 assert.equal(normalized.excluded,0);
 assert.equal(normalized.unmatchedProjected,0);
 day.legs.push(structuredClone(day.legs[0]));
 const duplicated=audit(capture(claims)).dailyLegAudit[1];
 assert.equal(duplicated.claimed,3);
 assert.equal(duplicated.projected,3);
 assert.equal(duplicated.excluded,0);
 assert.deepEqual(duplicated.legs.map(row=>row.claimIndex),[0,1,2]);
});

test('offline audit counts selected hotel boundary aliases as retained, not excluded links',()=>{
 const claims=value(),day=claims.days[1],hotel=claims.journey.lodging[0].chosenOptionId;
 day.legs[0].fromId=hotel;day.legs.at(-1).toId=hotel;
 const result=audit(capture(claims)),row=result.dailyLegAudit[1];
 assert.equal(result.currentResult,'conditional_draft');
 assert.equal(row.excluded,0);assert.equal(row.unmatchedProjected,0);
 assert.equal(row.claimed,row.projected);
 assert.equal(result.providerCalls,0);
});
test('offline daily leg audit returns no rows for a clarification or strict replay',()=>{
 const reason=referenceWholeTaskDefinition().format.schema.properties.question.anyOf[0].properties.reason.enum[0];
 const pair=capture({schemaVersion:3,result:'needs_input',days:[],journey:null,question:{question:'سؤال اصطناعي',reason}});
 assert.deepEqual(audit(pair).dailyLegAudit,[]);
 assert.equal(Object.hasOwn(replay(pair),'dailyLegAudit'),false);
});

test('offline daily leg audit does not treat a changed stored projection as the source of exclusions',()=>{
 const pair=capture();
 pair.report.projected.journey.referencePlan.days[1].legs.pop();
 const result=audit(pair);
 assert.equal(result.projectionMatches,false);
 assert.equal(result.dailyLegAudit[1].excluded,0);
 assert.equal(result.dailyLegAudit[1].claimed,result.dailyLegAudit[1].projected);
 assert.throws(()=>replay(pair),{code:'REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH'});
});

const reviewEnv={RIHLA_PLAN_MODEL:'gpt-6.2-sol',RIHLA_WHOLE_PILOT_RUN:SECOND_RUN};
function reviewScenario(t,artifacts){
 const directory=mkdtempSync(join(tmpdir(),'rihla-review-only-'));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const claimPath=join(directory,SECOND_RUN+'.claim.json'),reportPath=join(directory,SECOND_RUN+'.json');
 const claimText=JSON.stringify(artifacts.claim),reportText=JSON.stringify(artifacts.report);
 writeFileSync(claimPath,claimText,{mode:0o600});writeFileSync(reportPath,reportText,{mode:0o600});
 let live=true;
 const options={env:{...reviewEnv,RIHLA_REFERENCE_PILOT_DIR:directory},ownerId:WHOLE_PILOT_WEB_OWNER,
  authorize:owner=>live&&owner===WHOLE_PILOT_WEB_OWNER,expectedTransport:'injected_test',
  claimSha256:digest(claimText),reportSha256:digest(reportText)};
 return {claimText,reportText,claimPath,reportPath,directory,
  open:(extra={})=>createWholePilotReviewAccess({...options,...extra}),revoke:()=>{live=false}};
}
function reviewClaims(){
 const proposed=value();
 proposed.days[1].visits[0].kind='event';
 proposed.days[2].legs[0].fromId='unmatched-anchor';
 return proposed;
}
test('review-only Sol-02 view returns the current candidate and accounts for every proposed daily link',t=>{
 const artifacts=capture(reviewClaims(),reviewEnv),f=reviewScenario(t,artifacts);
 assert.equal(artifacts.report.result,'review_needed');
 const access=f.open(),view=access.read(SECOND_ID);
 assert.equal(view.kind,'whole_pilot_review_only');
 assert.equal(view.eligibleForSave,false);
 assert.equal(view.providerExecutionVerified,false);
 assert.equal(view.providerCalls,0);
 assert.equal(view.bookingExecuted,false);
 assert.equal(view.currentResult,'review_needed');
 assert.deepEqual(view.candidate,artifacts.report.projected.candidate);
 assert.ok(view.dailyLegAudit[1].legs.length>0);
 assert.ok(view.dailyLegAudit[1].legs.every(row=>row.exclusion==='UNVERIFIED_EVENT_ENDPOINT'));
 assert.ok(view.dailyLegAudit[2].legs.some(row=>row.diagnostics.includes('LEG_ADJACENCY_REVIEW')));
 for(const field of ['tripId','revision','approval','draft','projection','claims']){
  assert.equal(Object.hasOwn(view,field),false);
 }
 assert.deepEqual(Object.keys(access),['read']);
 assert.deepEqual(access.read(SECOND_ID),view);
 assert.equal(readFileSync(f.claimPath,'utf8'),f.claimText);
 assert.equal(readFileSync(f.reportPath,'utf8'),f.reportText);
 assert.equal(readdirSync(f.directory).length,2);
});
test('a historical review that now passes remains ineligible to save and does not use its stored candidate',t=>{
 const artifacts=capture(value(),reviewEnv),prior=artifacts.report.projected;
 assert.equal(artifacts.report.result,'conditional_draft');
 // Simulated historical validator, not a real Sol-02 response.
 artifacts.report.result='review_needed';
 const candidate=structuredClone(prior.journey);
 candidate.stops[0].city='untrusted stored label';
 artifacts.report.projected={status:'review_needed',candidate,issues:[],pending:prior.pending};
 const f=reviewScenario(t,artifacts),view=f.open().read(SECOND_ID);
 assert.equal(view.recordedResult,'review_needed');
 assert.equal(view.currentResult,'conditional_draft');
 assert.equal(view.resultMatches,false);
 assert.equal(view.projectionMatches,false);
 assert.equal(view.eligibleForSave,false);
 assert.deepEqual(view.candidate,prior.journey);
 assert.throws(()=>replayWholeReferencePilot(f.claimText,f.reportText,{env:reviewEnv}),{code:'REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH'});
 const audit=auditWholeReferencePilot(f.claimText,f.reportText,{env:reviewEnv});
 assert.equal(Object.hasOwn(audit,'candidate'),false);
 assert.equal(Object.hasOwn(audit,'projection'),false);
});
test('digest pins and trusted transport reject substituted pairs even if their internal identity agrees',t=>{
 const f=reviewScenario(t,capture(reviewClaims(),reviewEnv)),access=f.open();
 assert.throws(()=>f.open({claimSha256:'bad'}),{code:'PILOT_REVIEW_CONTEXT_REQUIRED'});
 assert.throws(()=>f.open({expectedTransport:'configured_provider'}).read(SECOND_ID),{code:'PILOT_REVIEW_CONTEXT_REQUIRED'});
 writeFileSync(f.reportPath,f.reportText+' ');
 assert.throws(()=>access.read(SECOND_ID),{code:'PILOT_REVIEW_ARTIFACT_MISMATCH'});
 writeFileSync(f.reportPath,f.reportText);
 writeFileSync(f.claimPath,f.claimText+' ');
 assert.throws(()=>access.read(SECOND_ID),{code:'PILOT_REVIEW_ARTIFACT_MISMATCH'});
});
test('read-only pinned report rejects malformed UTF-8 that has the same lossy text digest',t=>{
 const artifacts=capture(reviewClaims(),reviewEnv);
 artifacts.report.reportedModel='synthetic-\uFFFD-model';
 const f=reviewScenario(t,artifacts),access=f.open();
 assert.equal(access.read(SECOND_ID).reportedModel,artifacts.report.reportedModel);
 const correct=readFileSync(f.reportPath),replacement=Buffer.from('\uFFFD'),offset=correct.indexOf(replacement);
 assert.ok(offset>=0);
 const corrupted=Buffer.concat([correct.subarray(0,offset),Buffer.from([0xff]),correct.subarray(offset+replacement.length)]);
 assert.equal(corrupted.toString('utf8'),f.reportText);
 assert.notEqual(digest(corrupted),digest(correct));
 writeFileSync(f.reportPath,corrupted);
 assert.throws(()=>access.read(SECOND_ID),{code:'REFERENCE_WHOLE_ACCEPTANCE_ARTIFACT_INVALID'});
 writeFileSync(f.reportPath,correct);
 assert.equal(access.read(SECOND_ID).reportedModel,artifacts.report.reportedModel);
});
test('only the dedicated live operator and exact request may read, including after revocation',t=>{
 const f=reviewScenario(t,capture(reviewClaims(),reviewEnv));
 assert.throws(()=>f.open({ownerId:'other'}),{code:'PILOT_WEB_OPERATOR_REQUIRED'});
 assert.throws(()=>f.open({authorize:()=>1}),{code:'PILOT_WEB_OPERATOR_REQUIRED'});
 const access=f.open();
 assert.throws(()=>access.read('11111111-1111-4111-8111-111111111111'),{code:'PILOT_WEB_CONTEXT_MISMATCH'});
 f.revoke();
 assert.throws(()=>access.read(SECOND_ID),{code:'PILOT_WEB_OPERATOR_REQUIRED'});
 assert.throws(()=>f.open(),{code:'PILOT_WEB_OPERATOR_REQUIRED'});
});
test('a pinned report for the wrong request or without a reviewable candidate cannot be shown',t=>{
 const wrong=capture(reviewClaims(),reviewEnv);
 wrong.claim.requestFingerprint='0'.repeat(64);wrong.report.requestFingerprint=wrong.claim.requestFingerprint;
 assert.throws(()=>reviewScenario(t,wrong).open().read(SECOND_ID),{code:'REFERENCE_WHOLE_REPLAY_INVALID'});
 const good=reviewScenario(t,capture(value(),reviewEnv));
 assert.throws(()=>good.open().read(SECOND_ID),{code:'PILOT_REVIEW_CONTEXT_REQUIRED'});
 const bad=capture(reviewClaims(),reviewEnv);
 bad.report.claims.schemaVersion=999;
 assert.throws(()=>reviewScenario(t,bad).open().read(SECOND_ID),{code:'REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH'});
});

async function reviewHost(t,fixture,extra={}){
 const host=createWholePilotReviewServer({
  env:{...reviewEnv,RIHLA_REFERENCE_PILOT_DIR:fixture.directory},
  claimSha256:digest(fixture.claimText),reportSha256:digest(fixture.reportText),
  expectedTransport:'injected_test',...extra
 });
 t.after(()=>host.close());
 const url=await host.listen();
 async function check(status,error,{target=url,method='GET',token=host.token}={}){
  const res=await fetch(target,{method,headers:{Authorization:'Bearer '+token}});
  assert.equal(res.status,status);
  assert.equal(res.headers.get('cache-control'),'no-store');
  const data=await res.json();
  if(error)assert.deepEqual(data,{error});
  else assert.deepEqual(validateAgainst('WholePilotReviewDisplayProposed',data),[]);
  return data;
 }
 return {host,url,check};
}
test('Sol-02 HTTP review returns only the display fields, never writes and rechecks pins and session',async t=>{
 const f=reviewScenario(t,capture(reviewClaims(),reviewEnv));
 const {host,url,check}=await reviewHost(t,f);
 await check(401,'SESSION_NOT_LIVE',{token:'wrong'});
 await check(404,'NOT_FOUND',{target:url.replace(SECOND_ID,'11111111-1111-4111-8111-111111111111')});
 await check(400,'INVALID_REQUEST',{target:url+'?transport=injected_test'});
 await check(400,'INVALID_REQUEST',{target:url.replace(SECOND_ID,'malformed')});
 await check(404,'NOT_FOUND',{method:'POST'});
 for(const path of ['/itineraries/jobs','/trips','/save']){
  await check(404,'NOT_FOUND',{target:new URL(path,url),method:'POST'});
 }
 const data=await check(200);
 assert.equal(data.candidateDisplay,'structured');
 assert.deepEqual(data.candidate,f.open().read(SECOND_ID).candidate);
 assert.equal(data.eligibleForSave,false);
 assert.equal(data.providerCalls,0);
 assert.deepEqual(await check(200),data);
 assert.equal(readFileSync(f.claimPath,'utf8'),f.claimText);
 assert.equal(readFileSync(f.reportPath,'utf8'),f.reportText);
 assert.equal(readdirSync(f.directory).length,2);
 writeFileSync(f.reportPath,f.reportText+' ');
 await check(409,'REVIEW_NOT_AVAILABLE');
 rmSync(f.reportPath);
 await check(409,'REVIEW_NOT_AVAILABLE');
 host.revoke();
 await check(401,'SESSION_NOT_LIVE');
});
test('Sol-02 HTTP never promotes a changed historical verdict or allows expired credentials',async t=>{
 const pair=capture(value(),reviewEnv);
 assert.equal(pair.report.result,'conditional_draft');
 pair.report.result='review_needed';
 pair.report.projected={status:'review_needed'};
 const f=reviewScenario(t,pair);
 let now=1;
 const {check}=await reviewHost(t,f,{clock:()=>now});
 const data=await check(200);
 assert.equal(data.currentResult,'conditional_draft');
 assert.equal(data.eligibleForSave,false);
 assert.equal(data.resultMatches,false);
 now+=SESSION_MAX_MS;
 await check(401,'SESSION_NOT_LIVE');
 const wrong=await reviewHost(t,f,{expectedTransport:'configured_provider'});
 await wrong.check(409,'REVIEW_NOT_AVAILABLE');
});
test('Sol-02 display drops malformed candidates but rejects unsafe diagnostics and inconsistent counts',t=>{
 const f=reviewScenario(t,capture(reviewClaims(),reviewEnv));
 const view=f.open().read(SECOND_ID);
 view.candidate.stops[0].constructor='not a permitted field';
 const result=reviewDisplay(view);
 assert.equal(result.candidateDisplay,'diagnostics_only');
 assert.equal(result.candidate,null);
 assert.deepEqual(result.issues,view.issues);
 assert.deepEqual(result.dailyLegAudit,view.dailyLegAudit);
 assert.deepEqual(validateAgainst('WholePilotReviewDisplayProposed',result),[]);
 assert.throws(()=>reviewDisplay({...view,eligibleForSave:true}),/INVALID_REVIEW_DISPLAY/);
 assert.throws(()=>reviewDisplay({...view,issues:[{...view.issues[0],claims:[]}]}),/INVALID_REVIEW_DISPLAY/);
 view.dailyLegAudit[0].projected++;
 assert.throws(()=>reviewDisplay(view),/INVALID_REVIEW_DISPLAY/);
});
