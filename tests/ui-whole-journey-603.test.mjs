import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import nt from '../mobile/ui/new-trip-model.cjs';
import rv from '../mobile/ui/reference-plan-view.cjs';
import day from '../mobile/ui/reference-day-view.cjs';
import whole from '../mobile/ui/whole-journey.cjs';
import {assertSchema} from './contract-response-check.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const now=Date.parse('2026-12-18T12:00:00Z');
const {requestId,origin,destination,startDate}=sample.input;
const form={...nt.initialForm(now),wholeJourney:true,origin,destination,startDate,days:4};

test('whole request omits the anchor, includes departure city and does not weaken legacy input',()=>{
  const body=nt.buildRequest(form,requestId,now);
  assertSchema('ReferenceGenerationInputV2Proposed',body);
  assert.equal('basePlace' in body.planning,false);
  assert.equal(body.origin,origin);
  assert.equal(body.endDate,sample.input.endDate);
  assert.deepEqual(body.fixedAppointments,[]);
  assert.match(nt.check({...form,wholeJourney:false},now),/نقطة/);
  assert.match(nt.check({...form,origin:''},now),/مدينة المغادرة/);
  const manual={...form,dayPoint:'محطة الوصول'};
  assert.equal(nt.buildRequest(manual,requestId,now).planning.basePlace,manual.dayPoint);
  assert.notEqual(nt.attemptKey(form,now),nt.attemptKey(manual,now));
  assert.notEqual(nt.attemptKey(form,now),nt.attemptKey({...form,origin:'جدة'},now));
});

test('the server whole input receives no invented lodging or anchor',async()=>{
  const {referenceWholeInput}=await import('../server/reference-whole-input.mjs');
  const {modelInput}=referenceWholeInput(nt.buildRequest(form,requestId,now));
  assert.equal(modelInput.planning.basePlace,null);
  assert.equal(modelInput.origin,origin);
  assert.equal(modelInput.planning.mobility,null);
  assert.equal(modelInput.planning.zone,null);
  assert.equal(modelInput.planning.visitWindow.startBasis,'default');
  assert.equal(modelInput.planning.visitWindow.endBasis,'default');
});

test('whole journey keeps explicit choices and accepts destinations outside the local zone list',()=>{
  const other={...form,destination:'شمال البرتغال'};
  const body=nt.buildRequest(other,requestId,now);
  assertSchema('ReferenceGenerationInputV2Proposed',body);
  assert.deepEqual(body.planning,{});
  assert.deepEqual(body.activityPreferences,{interests:[]});
  const custom={...other,wholeMode:'walk',wholePace:'calm',start:'10:30'};
  const selected=nt.buildRequest(custom,requestId,now);
  assert.deepEqual(selected.planning,{start:630,mobility:{kind:'prefer',modes:['walk']}});
  assert.equal(selected.activityPreferences.maxDailyActivities,2);
  assert.notEqual(nt.attemptKey(other,now),nt.attemptKey(custom,now));
});

test('explicitly returning to a default hour still records the traveler choice',()=>{
  const first=nt.setDayHour(form,'start',570);
  const restored=nt.setDayHour(first,'start',540);
  assert.deepEqual(nt.buildRequest(restored,requestId,now).planning,{start:540});
  assert.notEqual(nt.attemptKey(restored,now),nt.attemptKey(form,now));
});

test('a budget estimate is distinct from an observed price',()=>{
  const j=structuredClone(sample.draft.journey);
  const cost=j.lodging[0].options[0].pricePerNight;
  const first=()=>JSON.stringify(whole.journeyRows(j,'d1'));
  assert.match(first(),/مبيت مدريد/);
  assert.match(first(),/تقدير النموذج للميزانية/);
  assert.doesNotMatch(first(),/سعر مرصود/);
  j.lodging[0].options[0].priceEvidence.basis='unknown';
  assert.equal(first().includes(cost.amount+' '+cost.currency),false);
  cost.fetchedAt='2026-12-15T07:30:00Z';
  assert.equal(first().includes(cost.amount+' '+cost.currency),true);
  assert.match(first(),/15 ديسمبر 2026 \u206607:30\u2069 بالتوقيت العالمي/);
});

test('unresolved daily transport cannot masquerade as a complete draft',()=>{
  const draft=structuredClone(sample.draft);
  const leg=draft.journey.referencePlan.days[0].legs[0];
  leg.durationMinutes=null;
  assert.equal(rv.fromDraft(draft),null);
  assert.equal(leg.durationMinutes,null);
});

test('whole web form reaches the model task once with no assumed anchors',async()=>{
  const {runWholeReferenceTaskFixture}=await import('../server/reference-whole-task-fixture.mjs');
  const calls=[];
  const fetcher=async(_url,options)=>{
    calls.push(JSON.parse(JSON.parse(options.body).input));
    return {ok:true,json:async()=>({status:'completed',output:[]})};
  };
  await runWholeReferenceTaskFixture(nt.buildRequest(form,requestId,now),{fetcher,readOwnedAppointments:()=>[]});
  assert.equal(calls.length,1);
  const [payload]=calls;
  assert.equal(payload.origin,origin);
  assert.equal(payload.destination,destination);
  assert.equal(payload.planning.basePlace,null);
  assert.equal(payload.planning.mobility,null);
  assert.equal(payload.planning.zone,null);
  assert.deepEqual(payload.ownedAppointments,[]);
});

test('draft and saved days use returned starts, transport and matching nights only',()=>{
  const draft=rv.fromDraft(sample.draft);
  const saved=rv.fromTripModel(sample.saved);
  assert.deepEqual(saved.plan,draft.plan);
  assert.equal(rv.fromDraft({...sample.draft,bookingExecuted:true}),null);
  assert.equal(rv.fromDraft({...sample.draft,canApprove:false}).canSave,false);
  for(const d of rv.planView(draft.plan).days){
    const view=day.referenceDayView({plan:saved.plan,dayId:d.id});
    assert.equal(view.startPlace,d.start);
    assert.equal(d.start,sample.draft.journey.referencePlan.days.find(x=>x.id===d.id).startPlace.name);
    assert.deepEqual(whole.journeyRows(saved.journey,d.id),whole.journeyRows(draft.journey,d.id));
  }
  const rows=id=>JSON.stringify(whole.journeyRows(saved.journey,id));
  assert.match(rows('d1'),/الذهاب · طيران/);
  assert.match(rows('d2'),/مبيت مدريد ب/);
  assert.doesNotMatch(rows('d2'),/الذهاب|إشبيلية/);
  assert.match(rows('d3'),/بديل · طيران/);
  assert.match(rows('d3'),/مبيت إشبيلية/);
  assert.doesNotMatch(rows('d3'),/مبيت مدريد/);
  assert.match(rows('d4'),/العودة · طيران/);
  assert.doesNotMatch(rows('d4'),/خيارات المبيت/);
  assert.deepEqual(whole.journeyRows(saved.journey,'unknown'),[]);
});

test('whole approval requires the reviewed draft identity, next revision and no booking',()=>{
  const {draft,saved}=sample;
  const trip={id:saved.id,revision:saved.revision};
  const reply={status:'itinerary_saved',trip,bookingExecuted:false};
  assert.equal(whole.savedRevision(reply,draft),saved.revision);
  for(const invalid of [null,{}, {...reply,status:'pending'}, {...reply,bookingExecuted:true},
    {...reply,trip:{...trip,id:'another'}}, {...reply,trip:draft.trip}, {...reply,trip:{...trip,revision:99}}]){
    assert.equal(whole.savedRevision(invalid,draft),null);
  }
});

test('saved journey reads cannot lose travel and lodging or fall behind the receipt',async()=>{
  const {matchesTrip}=await import('../mobile/ui/program-refresh.cjs');
  const {saved}=sample;
  const {id,revision}=saved;
  const bare={kind:saved.kind,id,revision,referencePlan:saved.journey.referencePlan};
  assert.equal(matchesTrip(saved,id,null,revision),true);
  assert.equal(matchesTrip(saved,id,null,revision+1),false);
  assert.equal(matchesTrip(bare,id,null,revision),false);
  assert.equal(matchesTrip(bare,id,saved),false);
  assert.equal(matchesTrip({...saved,journey:{}},id),false);
  assert.equal(matchesTrip(bare,id),true);
});

test('a matching receipt cannot hide broken journey links on readback',async()=>{
  const {matchesTrip}=await import('../mobile/ui/program-refresh.cjs');
  const {saved}=sample;
  for(const breakLink of [
    j=>{j.stops=[]},
    j=>{j.travelSegments.splice(1,1)},
    j=>{j.travelSegments[0].toStopId='elsewhere'},
    j=>{j.dayBindings[1]=j.dayBindings[0]},
    j=>{j.lodging=[]},
    j=>{j.lodging[0].chosenOptionId='missing'},
    j=>{j.dayBindings[0].lodgingGroupId=null},
    j=>{j.travelSegments[0].alternatives=null}
  ]){
    const model=structuredClone(saved);
    breakLink(model.journey);
    assert.equal(matchesTrip(model,saved.id,null,saved.revision),false);
  }
  const pending=structuredClone(saved);
  pending.journey.lodging=[];
  for(const binding of pending.journey.dayBindings) binding.lodgingGroupId=null;
  assert.equal(matchesTrip(pending,saved.id,null,saved.revision),true);
});

test('lost whole approval response recovers by reading the same saved job and model only',async()=>{
  const {recoverWholeSave}=await import('../mobile/ui/program-refresh.cjs');
  const {draft,saved}=sample;
  const status={requestId,status:'saved',savedTripId:saved.id};
  const reads=[];
  const api={
    jobStatus:async id=>{reads.push(id);return status},
    savedModel:async id=>{reads.push(id);return saved},
  };
  for(const error of [{offline:true,status:0},{status:408},{status:503}]){
    assert.deepEqual(await recoverWholeSave(api,requestId,draft,error),{id:saved.id,revision:saved.revision});
    assert.deepEqual(reads.splice(0),[requestId,saved.id]);
  }
  for(const error of [{status:403},{status:409},new Error('invalid receipt')]){
    assert.equal(await recoverWholeSave(api,requestId,draft,error),null);
  }
  assert.deepEqual(reads,[]);
});

test('uncertain save stays pending for unrelated, stale or incomplete reads',async()=>{
  const {recoverWholeSave}=await import('../mobile/ui/program-refresh.cjs');
  const {draft,saved}=sample;
  const status={requestId,status:'saved',savedTripId:saved.id};
  const recover=api=>recoverWholeSave(api,requestId,draft,{offline:true});
  for(const patch of [{requestId:'other'},{savedTripId:'other'},{status:'draft_ready'}]){
    assert.equal(await recover({jobStatus:async()=>({...status,...patch})}),null);
  }
  for(const patch of [{id:'other'},{revision:1},{revision:3},{journey:null},
    {journey:{...saved.journey,bookingExecuted:true}}]){
    assert.equal(await recover({jobStatus:async()=>status,savedModel:async()=>({...saved,...patch})}),null);
  }
});

test('only the advertised synthetic whole host receives whole jobs through the existing URL',async()=>{
  const {createApiSource}=await import('../mobile/ui/api-source.cjs');
  const health={fixture:true,generationStrategy:'reference_model',referenceWholeJourneyVersion:2,providerResponses:'synthetic'};
  const calls=[];
  const base='http://127.0.0.1:8788';
  const source=h=>createApiSource({base,token:'rihla-fixture-test',health:h,fetcher:async(url,init)=>{
    calls.push([url,init.method,JSON.parse(init.body)]);
    return {ok:true,json:async()=>({requestId,status:'queued'})};
  }});
  for(const key of Object.keys(health)){
    assert.equal(source({...health,[key]:undefined}).acceptWholeJob,undefined);
  }
  for(const change of [{fixture:false},{generationStrategy:'unified_fixture'},{referenceWholeJourneyVersion:3},{providerResponses:'live'}]){
    assert.equal(source({...health,...change}).acceptWholeJob,undefined);
  }
  assert.equal(source(null).acceptWholeJob,undefined);
  assert.deepEqual(await source(health).acceptWholeJob(sample.input),{requestId,status:'queued'});
  assert.deepEqual(calls,[[base+'/itineraries/jobs','POST',sample.input]]);
});

test('the model lodging pick follows its ID in the draft and saved days, never array order',()=>{
  for(const source of [rv.fromDraft(sample.draft),rv.fromTripModel(sample.saved)]){
    const j=structuredClone(source.journey);
    const group=j.lodging[0];
    const [first,second]=group.options;
    group.chosenOptionId=second.id;
    const lines=id=>whole.journeyRows(j,id).find(row=>row.title==='خيارات المبيت لهذه الليلة').lines;
    for(const id of ['d1','d2']){
      const [a,b]=lines(id);
      assert.ok(a.includes(first.name) && b.includes(second.name));
      assert.doesNotMatch(a,/ترشيح النموذج/);
      assert.match(b,/ترشيح النموذج/);
      assert.doesNotMatch(b,/حجز موثّق/);
    }
    assert.ok(lines('d3').every(line=>!line.includes(second.name)));
    second.bookingStatus='traveler_reported';
    assert.match(lines('d1')[1],/بحسب المسافر/);
    assert.doesNotMatch(lines('d1')[1],/ترشيح النموذج/);
    second.bookingStatus='proposal_only';
    group.selection='unselected';
    group.chosenOptionId=null;
    assert.doesNotMatch(lines('d1').join(' '),/ترشيح النموذج/);
  }
});

test('flight time estimates are marked independently of prices',()=>{
  const j=structuredClone(sample.draft.journey);
  const flight=j.travelSegments[0];
  flight.cost=null;
  const line=()=>whole.journeyRows(j,'d1')[0].lines[0];
  assert.match(line(),/توقيت تقديري/);
  flight.timing.basis='unknown';
  assert.doesNotMatch(line(),/توقيت تقديري/);
});
