import {createHash} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {newJourneyState,restoreProjectedJourneyState,restorePolicyBoundJourneyState,runJourney,journeySummary,JOURNEY_BUDGET} from '../server/research-journey.mjs';
import {projectJourneyProgress,validateJourneyProgressAdvance} from '../server/generation-journey-progress.mjs';
import {projectReviewCheckpoint} from '../server/research-enrich.mjs';
import {sourceRegistryTemplate} from '../server/research-source-coverage.mjs';
const input={destination:'City',startDate:'2027-01-01',endDate:'2027-01-02',planning:{zone:'Europe/Madrid'}};
function fixture({gaps=true,failReview=false,failDiscovery=false}={}){
 const state=newJourneyState(input,['agenda.example.org']),calls=[],snapshots=[];
 const cards=[{id:'activity-1'}],extra=[{id:'unified-supplement-1'}];
 const services={
  validate:x=>x,
  discover:async(b,o)=>{calls.push(o.profile);if(failDiscovery&&o.profile==='discovery')throw Object.assign(Error('failure'),{code:'UNSOURCED_RESULT'});if(failReview&&o.profile==='review')throw Object.assign(Error('failure'),{code:'UNSOURCED_RESULT'});return {status:'research_candidate',text:'saved raw report'}},
  extract:async(b,o)=>{assert.equal(o.localOnly,true);assert.equal(o.reuseReport.text,'saved raw report');return {cards}},
  enrich:async(b,r,o)=>{assert.equal(o.allowSupplement,false);let errors=[];try{await o.discoverer(b,{profile:'review'})}catch(e){errors=[{code:e.code}]};return {cards:r.cards,supplementalCandidates:[],errors}},
  inspect:async(s,o)=>{assert.ok(o.hosts.has('agenda.example.org'));calls.push('sources:'+o.maxPages);return {status:'direct_source_inspection',pages:[],sourceRequests:o.maxPages}},
  reconcile:(s,i)=>({canApprove:false,summary:{candidates:s.result.cards.length+(s.result.supplementalCandidates??[]).length},discovery:{required:gaps},activities:[]}),
  supplement:async(s,i,o)=>{assert.equal(o.supplement,true);await o.discoverer(s.input,{profile:'supplement'});return {supplementalCandidates:extra}}
 };
 const save=s=>snapshots.push(JSON.parse(JSON.stringify(s)));
 return {state,calls,snapshots,services,save};
}
test('one workflow reviews supplemental candidates and respects budgets',async()=>{
 const f=fixture();const r=await runJourney(f.state,f);assert.deepEqual(f.calls,['discovery','review','sources:8','supplement','review','sources:4']);assert.equal(r.summary.candidates,2);assert.equal(r.canApprove,false);const s=journeySummary(f.state);assert.equal(s.providerRequestsAttempted,JOURNEY_BUDGET.providerRequests);assert.equal(s.sourceRequests,12);assert.ok(f.snapshots.some(x=>x.stages['provider:discovery']?.status==='started'));assert.equal(f.state.stages['provider:discovery'].value.text,'saved raw report');
});
test('completed run is replayed without new calls',async()=>{
 const f=fixture();await runJourney(f.state,f);const n=f.calls.length;await runJourney(f.state,f);assert.equal(f.calls.length,n);
});
test('sufficient coverage skips supplementation and second source inspection',async()=>{
 const f=fixture({gaps:false});await runJourney(f.state,f);assert.deepEqual(f.calls,['discovery','review','sources:8']);
});
test('failed primary review stops further paid discovery but preserves partial draft',async()=>{
 const f=fixture({failReview:true});const r=await runJourney(f.state,f);assert.deepEqual(f.calls,['discovery','review','sources:8']);assert.equal(r.canApprove,false);assert.equal(f.state.stages['provider:primary_review'].status,'failed');
});
test('interrupted paid stage never repeats on resume',async()=>{
 const f=fixture();f.state.stages['provider:discovery']={status:'started'};await assert.rejects(runJourney(f.state,f),{code:'STAGE_REQUIRES_REVIEW'});assert.equal(f.calls.length,0);
});
test('failed discovery is persisted and not automatically retried',async()=>{
 const f=fixture({failDiscovery:true});await assert.rejects(runJourney(f.state,f),{code:'UNSOURCED_RESULT'});await assert.rejects(runJourney(f.state,f),{code:'STAGE_REQUIRES_REVIEW'});assert.deepEqual(f.calls,['discovery']);assert.equal(f.state.status,'blocked');
});
test('expired state and missing host allowlist fail before network calls',async()=>{
 const f=fixture();f.state.createdAt=Date.now()-86400001;await assert.rejects(runJourney(f.state,f),{code:'JOURNEY_STALE'});assert.equal(f.calls.length,0);assert.throws(()=>newJourneyState(input,[]),{code:'APPROVED_HOSTS_REQUIRED'});
});

test('journey stores internal critical-field diagnostics without changing returned draft or calling providers again',async()=>{
 const f=fixture({gaps:false});
 const result=await runJourney(f.state,f);
 assert.equal(result.criticalFields,undefined);
 const diagnostics=journeySummary(f.state).criticalFields;
 assert.equal(diagnostics.status,'diagnostic_only');assert.equal(diagnostics.discovered,1);assert.equal(diagnostics.providerRequests,0);assert.equal(diagnostics.verifiedReady,null);
 assert.deepEqual(f.calls,['discovery','review','sources:8']);
});

test('unused source capacity repairs only unread attributed candidate sources and re-reconciles without paid discovery',async()=>{
 const f=fixture({gaps:false}),url='https://agenda.example.org/first',other=url+'/other';
 f.services.extract=async()=>({cards:[{id:'a',name:'Museum',kind:'place',sources:[{url},{url:other}]}]});
 f.services.inspect=async(s,o)=>{
  f.calls.push(o.onlyUrls?'targeted':'primary');
  if(o.onlyUrls){assert.deepEqual(o.onlyUrls,[other]);assert.equal(o.maxPages,11);return {pages:[{url:other,status:'retrieved',activities:[{activityId:'a'}]}],sourceRequests:1}}
  return {pages:[{url,status:'retrieved'}],sourceRequests:1};
 };
 f.services.reconcile=(s,i)=>({discovery:{required:false},activities:[{id:'a',name:'Museum',place:'Venue',status:i.pages.length===2?'tentative_review_window':'pending'}],preview:{trip:{days:[]}}});
 const result=await runJourney(f.state,f);
 assert.equal(result.activities[0].status,'tentative_review_window');
 assert.deepEqual(f.calls,['discovery','review','primary','targeted']);
 assert.equal(journeySummary(f.state).sourceRequests,2);
 assert.equal(journeySummary(f.state).criticalInspection.unattemptedTargets,0);
 await runJourney(f.state,f);assert.equal(f.calls.length,4);
});

test('journey uses a spare review request for exact pending date window and rereads new citation',async()=>{
 const f=fixture({gaps:false}),url='https://agenda.example.org/first',fresh=url+'/new';
 f.services.extract=async()=>({cards:[{id:'activity-1',name:'Market',place:'Square',kind:'event',sources:[{url}]}]});
 f.services.discover=async(b,o)=>{
  f.calls.push(o.profile);
  if(!b.candidates)return {status:'research_candidate',text:'baseline'};
  assert.equal(b.candidates[0].id,'activity-1');
  assert.deepEqual(b.candidates[0].fields,['date','hours','closure']);
  const text='1) activity-1 — Market — Square — 2027-01-02 — OPEN 10:00–12:00 SRC';
  return {status:'research_candidate',text,citationParts:[{text,annotations:[{url:fresh,start_index:text.indexOf('SRC'),end_index:text.length}]}]};
 };
 f.services.inspect=async(s,o)=>{
  f.calls.push(o.onlyUrls?'targeted':'primary');
  const u=o.onlyUrls?fresh:url;
  if(o.onlyUrls)assert.deepEqual(o.onlyUrls,[fresh]);
  return {pages:[{url:u,status:'retrieved'}],sourceRequests:1};
 };
 f.services.reconcile=(s,i)=>{
  const observed=s.result.cards[0].sourceReview?.observations?.length;
  return {discovery:{required:false},activities:[{id:'activity-1',name:'Market',place:'Square',status:observed&&i.pages.length===2?'tentative_review_window':'pending',issues:observed?[]:['DATE_SPECIFIC_WINDOW_REQUIRED']}]};
 };
 const result=await runJourney(f.state,f);
 assert.equal(result.activities[0].status,'tentative_review_window');
 assert.deepEqual(f.calls,['discovery','review','primary','review','targeted']);
 assert.equal(journeySummary(f.state).providerRequestsAttempted,3);
 assert.equal(journeySummary(f.state).criticalReview.findings,1);
});

test('journey summary includes internal readiness audit without changing draft contract',async()=>{
 const f=fixture({gaps:false});const out=await runJourney(f.state,f);
 assert.equal(out.finalVerification,undefined);assert.equal(journeySummary(f.state).finalVerification.status,'internal_readiness_audit');assert.equal(journeySummary(f.state).finalVerification.ready,0);
});

test('new citation is read even when the repaired candidate is tentative and not allocated',async()=>{
 const f=fixture({gaps:false}),url='https://agenda.example.org/first',fresh=url+'/new';
 f.services.extract=async()=>({cards:[{id:'activity-1',name:'Market',place:'Square',kind:'event',sources:[{url}]}]});
 f.services.discover=async(b,o)=>{
  f.calls.push(o.profile);
  if(!b.candidates)return {status:'research_candidate',text:'baseline'};
  const text='1) activity-1 — Market — Square — 2027-01-02 — OPEN 10:00–12:00 SRC';
  return {status:'research_candidate',text,citationParts:[{text,annotations:[{url:fresh,start_index:text.indexOf('SRC'),end_index:text.length}]}]};
 };
 f.services.inspect=async(s,o)=>{
  f.calls.push(o.onlyUrls?'targeted':'primary');
  if(o.onlyUrls){assert.deepEqual(o.onlyUrls,[fresh]);}
  return {pages:[{url:o.onlyUrls?fresh:url,status:'retrieved'}],sourceRequests:1};
 };
 f.services.reconcile=(s,i)=>{
  const observed=s.result.cards[0].sourceReview?.observations?.length;
  return {discovery:{required:false},activities:[{id:'activity-1',name:'Market',place:'Square',status:observed?'tentative_review_window':'pending',issues:observed?[]:['DATE_SPECIFIC_WINDOW_REQUIRED']}],preview:{trip:{days:[]}}};
 };
 const result=await runJourney(f.state,f);
 assert.equal(result.activities[0].status,'tentative_review_window');assert.deepEqual(f.calls,['discovery','review','primary','review','targeted']);
 assert.equal(journeySummary(f.state).sourceRequests,2);assert.equal(journeySummary(f.state).criticalInspection.unattemptedTargets,0);
});

test('resume local extraction and orchestration from checkpoints without replaying completed provider calls',async()=>{
 const original=fixture();const expected=await runJourney(original.state,original);
 const cases=[
  ['extract_local',null,['review','sources:8','supplement','review','sources:4']],
  ['review_primary','provider:primary_review',['sources:8','supplement','review','sources:4']],
  ['discover_supplement','provider:supplement_discovery',['review','sources:4']],
  ['review_supplement','provider:supplement_review',['sources:4']],
  ['reconcile_final',null,[]]
 ];
 for(const [stage,child,calls] of cases){
  const snapshot=original.snapshots.find(x=>x.stages[stage]?.status==='started'&&(!child||x.stages[child]?.status==='completed'));
  assert.ok(snapshot,stage);
  const resumed=fixture();
  assert.deepEqual(await runJourney(structuredClone(snapshot),resumed),expected,stage);
  assert.deepEqual(resumed.calls,calls,stage);
 }
});
test('interrupted orchestrator with a child not yet started can start that child exactly once',async()=>{
 const original=fixture();await runJourney(original.state,original);
 const snapshot=original.snapshots.find(x=>x.stages.review_primary?.status==='started'&&!x.stages['provider:primary_review']);
 assert.ok(snapshot);
 const resumed=fixture();await runJourney(structuredClone(snapshot),resumed);
 assert.deepEqual(resumed.calls,['review','sources:8','supplement','review','sources:4']);
});
test('interrupted external child or source inspection remains blocked with no additional network work',async()=>{
 const original=fixture();await runJourney(original.state,original);
 for(const name of ['provider:primary_review','provider:supplement_discovery','provider:supplement_review','inspect_primary','inspect_supplement']){
  const snapshot=original.snapshots.find(x=>x.stages[name]?.status==='started');
  assert.ok(snapshot,name);
  const resumed=fixture();await assert.rejects(runJourney(structuredClone(snapshot),resumed),{code:'STAGE_REQUIRES_REVIEW'});
  assert.deepEqual(resumed.calls,[],name);
 }
});

test('failed durable checkpoint halts the run even when review orchestration catches the error',async()=>{
 for(const status of ['started','completed']){
  const f=fixture(),failure=Object.assign(Error('synthetic storage failure'),{code:'CHECKPOINT_WRITE_FAILED'});
  let failed=false,writesAfterFailure=0;
  const save=s=>{
   if(failed){writesAfterFailure++;return}
   if(s.stages['provider:primary_review']?.status===status){failed=true;throw failure}
   f.save(s);
  };
  await assert.rejects(runJourney(f.state,{...f,save}),e=>e===failure);
  assert.deepEqual(f.calls,status==='started'?['discovery']:['discovery','review']);
  assert.equal(writesAfterFailure,0);
  assert.equal(f.state.status,'blocked');
  assert.equal(f.state.stages['provider:primary_review'].status,status);
  assert.equal(f.state.stages.inspect_primary,undefined);
 }
});
test('failed critical review checkpoint prevents targeted inspection and partial draft publication',async()=>{
 const f=fixture({gaps:false}),url='https://agenda.example.org/first';
 f.services.extract=async()=>({cards:[{id:'activity-1',name:'Market',place:'Square',kind:'event',sources:[{url}]}]});
 f.services.reconcile=()=>({discovery:{required:false},activities:[{id:'activity-1',name:'Market',place:'Square',status:'pending',issues:['DATE_SPECIFIC_WINDOW_REQUIRED']}]});
 const failure=Object.assign(Error('synthetic storage failure'),{code:'CHECKPOINT_WRITE_FAILED'});
 let failed=false,writesAfterFailure=0;
 const save=s=>{
  if(failed){writesAfterFailure++;return}
  if(s.stages['provider:critical_review']?.status==='completed'){failed=true;throw failure}
  f.save(s);
 };
 await assert.rejects(runJourney(f.state,{...f,save}),e=>e===failure);
 assert.deepEqual(f.calls,['discovery','review','sources:8','review']);
 assert.equal(f.state.status,'blocked');assert.equal(f.state.result,undefined);
 assert.equal(f.state.stages['provider:critical_review'].status,'completed');
 assert.equal(f.state.stages.inspect_critical,undefined);
 assert.equal(writesAfterFailure,0);
});
test('failed terminal checkpoint is not retried as a blocked write',async()=>{
 const f=fixture({gaps:false}),failure=Error('synthetic terminal storage failure');
 let failed=false,writesAfterFailure=0;
 const save=s=>{
  if(failed){writesAfterFailure++;return}
  if(s.status==='completed'){failed=true;throw failure}
  f.save(s);
 };
 await assert.rejects(runJourney(f.state,{...f,save}),e=>e===failure);
 assert.equal(f.state.status,'blocked');assert.equal(writesAfterFailure,0);
 assert.equal(f.snapshots.at(-1).status,'running');
});

function projectedResults(snapshot){
 const results={};
 for(const [name,step] of Object.entries(snapshot.stages)){
  if(step.status!=='completed')continue;
  if(name==='provider:discovery'||name==='provider:supplement_discovery'){
   results[name]={version:1,status:'research_candidate',cards:[]};
  }else if(name.startsWith('provider:')){
   results[name]={version:1,status:'review_checkpoint',findings:[],rejected:[]};
  }else if(name.startsWith('inspect_'))results[name]=step.value;
 }
 return results;
}
function projectedFixture(snapshot){
 const progress=projectJourneyProgress(snapshot);
 const state=restoreProjectedJourneyState(input,snapshot.hosts,progress,projectedResults(snapshot));
 const f=fixture();
 f.services.extract=async(b,o)=>{
  assert.equal(o.localOnly,true);assert.equal(o.reuseReport.status,'research_candidate');
  return {cards:[{id:'activity-1'}]};
 };
 let previous=progress;
 f.save=s=>{
  const next=projectJourneyProgress(s);validateJourneyProgressAdvance(previous,next);
  previous=next;
 };
 return {state,f};
}
test('projected journal reconstructs completed local stages without rewriting their times or contacting completed providers',async()=>{
 const original=fixture(),expected=await runJourney(original.state,original);
 const snapshot=original.snapshots.find(s=>s.stages.reconcile_final?.status==='started');
 const {state,f}=projectedFixture(snapshot);
 assert.equal(Object.hasOwn(state.stages.review_primary,'value'),false);
 const old=projectJourneyProgress(state);
 assert.deepEqual(await runJourney(state,f),expected);
 assert.deepEqual(f.calls,[]);
 const current=projectJourneyProgress(state);
 for(const prior of old.stages.filter(s=>s.status==='completed')){
  assert.deepEqual(current.stages.find(s=>s.name===prior.name),prior);
 }
});
test('projected interrupted orchestration may start its previously unstarted external child',async()=>{
 const original=fixture(),expected=await runJourney(original.state,original);
 const snapshot=original.snapshots.find(s=>s.stages.review_primary?.status==='started'&&!s.stages['provider:primary_review']);
 const {state,f}=projectedFixture(snapshot);
 assert.deepEqual(await runJourney(state,f),expected);
 assert.deepEqual(f.calls,['review','sources:8','supplement','review','sources:4']);
});
test('projected recovery rejects missing completed external evidence and unknown outcomes before execution',async()=>{
 const original=fixture();await runJourney(original.state,original);
 const snapshot=original.snapshots.find(s=>s.stages.reconcile_final?.status==='started');
 const results=projectedResults(snapshot);delete results['provider:primary_review'];
 assert.throws(()=>restoreProjectedJourneyState(input,snapshot.hosts,projectJourneyProgress(snapshot),results),{code:'STAGE_REQUIRES_REVIEW'});
 const unknown=original.snapshots.find(s=>s.stages['provider:primary_review']?.status==='started');
 assert.throws(()=>projectedFixture(unknown),{code:'STAGE_REQUIRES_REVIEW'});
 const malformed=projectJourneyProgress(snapshot);malformed.stages.push(malformed.stages[0]);
 assert.throws(()=>restoreProjectedJourneyState(input,snapshot.hosts,malformed,projectedResults(snapshot)),{code:'GENERATION_PROGRESS_INVALID'});
});
test('reconstructing a completed orchestrator cannot silently start a new external child',async()=>{
 const original=fixture();await runJourney(original.state,original);
 const snapshot=structuredClone(original.snapshots.find(s=>s.stages.review_primary?.status==='completed'));
 delete snapshot.stages['provider:primary_review'];
 const {state,f}=projectedFixture(snapshot);
 await assert.rejects(runJourney(state,f),{code:'STAGE_REQUIRES_REVIEW'});
 assert.deepEqual(f.calls,[]);assert.equal(state.result,undefined);
});
test('projected recovery stops if recomputation would skip an already recorded stage',async()=>{
 const original=fixture();await runJourney(original.state,original);
 const snapshot=original.snapshots.find(s=>s.stages.reconcile_final?.status==='started');
 const {state,f}=projectedFixture(snapshot);
 const reconcile=f.services.reconcile;
 f.services.reconcile=(s,i)=>({...reconcile(s,i),discovery:{required:false}});
 await assert.rejects(runJourney(state,f),{code:'STAGE_REQUIRES_REVIEW'});
 assert.deepEqual(f.calls,[]);assert.equal(state.result,undefined);
});

test('policy-bound recovery accepts identical current policy and rejects removed or newly added hosts before execution',async()=>{
 const f=fixture({gaps:false});await runJourney(f.state,f);
 const snapshot=f.snapshots.find(s=>s.stages.review_primary?.status==='started');
 const progress=projectJourneyProgress(snapshot),results=projectedResults(snapshot);
 assert.match(progress.sourcePolicyFingerprint,/^[a-f0-9]{64}$/);
 assert.ok(!JSON.stringify(progress).includes('agenda.example.org'));
 const restored=restorePolicyBoundJourneyState(input,['AGENDA.EXAMPLE.ORG','agenda.example.org'],null,progress,results);
 assert.equal(projectJourneyProgress(restored).sourcePolicyFingerprint,progress.sourcePolicyFingerprint);
 for(const hosts of [['other.example.org'],['agenda.example.org','new.example.org']]){
  assert.throws(()=>restorePolicyBoundJourneyState(input,hosts,null,progress,results),{code:'STAGE_REQUIRES_REVIEW'});
 }
 const legacy={...progress};delete legacy.sourcePolicyFingerprint;
 assert.throws(()=>restorePolicyBoundJourneyState(input,snapshot.hosts,null,legacy,results),{code:'STAGE_REQUIRES_REVIEW'});
 assert.throws(()=>validateJourneyProgressAdvance(progress,{...progress,sourcePolicyFingerprint:'0'.repeat(64)}),{code:'GENERATION_PROGRESS_INVALID'});
});
test('policy-bound recovery does not inherit changed registry authority or destination',()=>{
 const f=fixture(),registry=sourceRegistryTemplate(input.destination);
 registry.languages=['en'];
 const category=registry.categories.find(c=>c.category==='organizers');
 Object.assign(category,{access:'public_review_allowed',basis:'Public event pages',sources:[{id:'agenda',name:'Agenda',host:'agenda.example.org',pathPrefix:'/events',language:'en',activityTypes:['market'],basis:'Public calendar'}]});
 f.state.sourceRegistry=registry;
 const progress=projectJourneyProgress(f.state);
 const restored=restorePolicyBoundJourneyState(input,f.state.hosts,structuredClone(registry),progress,{});
 assert.deepEqual(restored.sourceRegistry,registry);
 const changed=structuredClone(registry);changed.categories.find(c=>c.category==='organizers').sources[0].pathPrefix='/';
 assert.throws(()=>restorePolicyBoundJourneyState(input,f.state.hosts,changed,progress,{}),{code:'STAGE_REQUIRES_REVIEW'});
 assert.throws(()=>restorePolicyBoundJourneyState(input,f.state.hosts,null,progress,{}),{code:'STAGE_REQUIRES_REVIEW'});
 assert.throws(()=>restorePolicyBoundJourneyState({...input,destination:'Other'},f.state.hosts,null,progress,{}),{code:'STAGE_REQUIRES_REVIEW'});
});

test('policy-bound recovery rejects unauthorized direct inspection evidence and excess source budget',()=>{
 const f=fixture(),state=f.state,progress=projectJourneyProgress(state);
 const inspection={status:'direct_source_inspection',providerRequests:0,sourceRequests:1,canApprove:false,pages:[{url:'https://other.example.org/event',status:'unavailable',reason:'FETCH_FAILED'}],skipped:[],summary:{},note:''};
 const results={inspect_primary:inspection};
 const historical={...progress,status:'running',stages:[{name:'inspect_primary',status:'completed',startedAt:progress.createdAt,completedAt:progress.createdAt}]};
 assert.throws(()=>restorePolicyBoundJourneyState(input,state.hosts,null,historical,results),{code:'GENERATION_INSPECTION_INVALID'});
 inspection.pages=Array.from({length:13},(_,i)=>({url:'https://agenda.example.org/event/'+i,status:'unavailable',reason:'FETCH_FAILED'}));inspection.sourceRequests=13;
 assert.throws(()=>restorePolicyBoundJourneyState(input,state.hosts,null,historical,results),{code:'STAGE_REQUIRES_REVIEW'});
});

test('policy-bound replay cannot swallow a recovered review identity mismatch and then contact another source',async()=>{
 const original=fixture({gaps:false});await runJourney(original.state,original);
 const snapshot=original.snapshots.find(s=>s.stages['provider:primary_review']?.status==='completed');
 const results=projectedResults(snapshot),card={id:'activity-1',name:'Market',place:'Square'};
 const body={...input,preferences:'family'};
 results['provider:primary_review']=projectReviewCheckpoint({status:'research_candidate',citationParts:[],sources:[]},[card],body);
 const state=restorePolicyBoundJourneyState(body,snapshot.hosts,null,projectJourneyProgress(snapshot),results);
 const f=fixture({gaps:false});
 f.services.extract=async()=>({cards:[{...card,place:'Other'}]});
 f.services.enrich=async(b,r,o)=>{try{await o.discoverer({...b,candidates:r.cards},{profile:'review'})}catch{}return {cards:r.cards,supplementalCandidates:[],errors:[]}};
 await assert.rejects(runJourney(state,f),{code:'STAGE_REQUIRES_REVIEW'});
 assert.deepEqual(f.calls,[]);assert.equal(state.result,undefined);
});

test('expanded workflow reserves a fifth request for unresolved date windows only',async()=>{
 for(const profile of ['legacy','expanded_v1']){
  const f=fixture(),url='https://agenda.example.org/event';
  f.state.modelBudgetProfile=profile;
  f.services.extract=async()=>({cards:[{id:'activity-1',name:'Market',place:'Square',kind:'event',sources:[{url}]}]});
  f.services.reconcile=(s,i)=>({discovery:{required:true},activities:[{id:'activity-1',name:'Market',place:'Square',status:'pending',issues:['DATE_SPECIFIC_WINDOW_REQUIRED']}]});
  const payloads=[];
  f.services.discover=async(b,o)=>{
   f.calls.push(o.profile);payloads.push(b);
   assert.equal(o.modelBudgetProfile,profile==='expanded_v1'?profile:undefined);
   return {status:'research_candidate',text:'saved raw report'};
  };
  await runJourney(f.state,f);
  const summary=journeySummary(f.state);
  assert.equal(summary.providerRequestsAttempted,profile==='expanded_v1'?5:4);
  assert.equal(summary.budget.providerRequests,profile==='expanded_v1'?5:4);
  if(profile==='expanded_v1'){
   assert.deepEqual(payloads[4].candidates.map(c=>({id:c.id,name:c.name,place:c.place,fields:c.fields})),[{id:'activity-1',name:'Market',place:'Square',fields:['date','hours','closure']}]);
  }else{assert.equal(payloads.length,4)}
  const count=f.calls.length;
  await runJourney(f.state,f);
  assert.equal(f.calls.length,count);
 }
 const complete=fixture({gaps:false});
 complete.state.modelBudgetProfile='expanded_v1';
 await runJourney(complete.state,complete);
 assert.equal(journeySummary(complete.state).providerRequestsAttempted,2);
});
test('model profile is bound to recovery without invalidating default fingerprints',()=>{
 const state=newJourneyState(input,['agenda.example.org'],Date.now(),12,'expanded_v1');
 const progress=projectJourneyProgress(state);
 assert.throws(()=>restorePolicyBoundJourneyState(input,state.hosts,null,progress,{}),{code:'STAGE_REQUIRES_REVIEW'});
 const restored=restorePolicyBoundJourneyState(input,state.hosts,null,progress,{},12,'expanded_v1');
 assert.equal(journeySummary(restored).budget.toolCalls,64);
 assert.equal(journeySummary(restored).budget.outputTokens,105000);
 const legacy=newJourneyState(input,state.hosts,state.createdAt);
 const historical=createHash('sha256').update(JSON.stringify({version:1,destination:input.destination,hosts:state.hosts,registry:null})).digest('hex');
 const old={...projectJourneyProgress(legacy),sourcePolicyFingerprint:historical};
 assert.equal(projectJourneyProgress(legacy).sourcePolicyFingerprint,historical);
 assert.equal(journeySummary(restorePolicyBoundJourneyState(input,state.hosts,null,old,{})).budget.providerRequests,4);
});

test('legacy journey rejects an over-budget restored provider journal before any external call',async()=>{
 const f=fixture(),state=f.state;
 const names=['discovery','primary_review','supplement_discovery','supplement_review','critical_review'];
 const now=state.createdAt,results={};
 for(const name of names){
  const key='provider:'+name;
  state.stages[key]={status:'completed',startedAt:now,completedAt:now};
  results[key]=name.includes('discovery')?{version:1,status:'research_candidate',cards:[]}:{version:1,status:'review_checkpoint',findings:[],rejected:[]};
 }
 state.status='running';
 assert.throws(()=>restorePolicyBoundJourneyState(input,state.hosts,null,projectJourneyProgress(state),results),{code:'STAGE_REQUIRES_REVIEW'});
 await assert.rejects(runJourney(state,f),{code:'STAGE_REQUIRES_REVIEW'});
 assert.deepEqual(f.calls,[]);
});
