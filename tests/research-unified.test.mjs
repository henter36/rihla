import {projectDiscoveryCheckpoint} from '../server/research-plan.mjs';
import {sourceRegistryTemplate} from '../server/research-source-coverage.mjs';
import {inspectSources} from '../server/research-source-inspection.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileEvidence,unifiedResearch} from '../server/research-unified.mjs';
const input={destination:'Girona',startDate:'2027-01-01',endDate:'2027-01-03',preferences:'family',planning:{basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200}};
const url='https://example.org/markets';
const card={id:'activity-1',name:'Mercat de les Flors (سوق الزهور)',place:'Rambla de la Llibertat',kind:'event',description:'market',date:null,start:null,end:null,priceText:null,bookingUrl:null,sources:[{url}],calendar:{type:'weekly',weekdays:[6],visitMinutes:30,excludedDates:[],eligibleDates:['2027-01-02'],warnings:[],openingStart:'09:00',openingEnd:'14:00'}};
function fixture({findings=[],context='Mercat de les flors\nDates: Dissabtes',c=card}={}){
 const saved={input,result:{cards:[{...c,sourceReview:{observations:findings}}],supplementalCandidates:[]}};
 const inspection={status:'direct_source_inspection',pages:[{url,format:'html',status:'retrieved',activities:[{activityId:c.id,textEvidence:{matches:[{context,excerpt:'Mercat de les flors',matchedName:'Mercat de les Flors',page:null}]}}]}]};
 return [saved,inspection];
}
const open={activityId:'activity-1',date:'2027-01-02',state:'open',start:'09:00',end:'14:00',sources:[{url}],evidence:'review'};
const offline={env:{},fetcher:async()=>{throw Error('network forbidden')}};
test('weekly direct evidence alone remains a conditional alternative, not a scheduled visit',()=>{
 const r=reconcileEvidence(...fixture());assert.equal(r.summary.scheduled,0);assert.equal(r.alternatives.length,1);assert.deepEqual(r.alternatives[0].dates,['2027-01-02']);assert.equal(r.canApprove,false);
});
test('consistent reviewed window remains tentative and retains source provenance',()=>{
 const args=fixture({findings:[open]});const before=JSON.stringify(args);
 const r=reconcileEvidence(...args);assert.equal(r.summary.scheduled,1);assert.equal(r.activities[0].directEvidenceCount,1);assert.equal(r.summary.confirmed,0);assert.equal(JSON.stringify(args),before);
});
test('direct labeled hours conflicting with reviewed window withhold visit',()=>{
 const r=reconcileEvidence(...fixture({findings:[open],context:'Mercat de les flors\nDates: Dissabtes\nHorari: 12:00–14:00'}));assert.equal(r.summary.scheduled,0);assert.equal(r.activities[0].issues[0],'DIRECT_SCHEDULE_CONTRADICTION');
});
test('direct recurring day conflicting with review prevents scheduling',()=>{
 const r=reconcileEvidence(...fixture({findings:[open],context:'Mercat de les flors\nDates: Diumenges'}));assert.equal(r.summary.scheduled,0);
});
test('default pipeline makes zero provider calls and reports coverage gaps',async()=>{
 let calls=0;const r=await unifiedResearch(...fixture(),{...offline,discoverer:async()=>{calls++;throw Error('unexpected')}});
 assert.equal(calls,0);assert.equal(r.providerRequests,0);assert.equal(r.discovery.gaps.length,3);
});
test('explicit supplement uses one request and preserves draft on failure',async()=>{
 let calls=0;const r=await unifiedResearch(...fixture(),{...offline,supplement:true,discoverer:async(b,o)=>{calls++;assert.equal(o.profile,'supplement');assert.equal(b.uncoveredDates.length,3);throw Object.assign(Error('failure'),{code:'UNSOURCED_RESULT'})}});
 assert.equal(calls,1);assert.equal(r.supplementAttempt.status,'failed');assert.equal(r.providerRequests,1);assert.equal(r.summary.candidates,1);
});
test('new supplementary discoveries remain unreviewed and outside timeline',async()=>{
 const text='1) New Workshop — Studio — 2027-01-01 إلى 2027-01-03؛ 10:00–12:00. زيارة 30 دقيقة. SRC';
 const pos=Array.from(text.slice(0,text.indexOf('SRC'))).length;
 const report={status:'research_candidate',text,citationParts:[{text,annotations:[{url:'https://example.org/workshop',start_index:pos,end_index:pos+3}]}]};
 const r=await unifiedResearch(...fixture(),{...offline,supplement:true,discoverer:async()=>report});
 assert.equal(r.supplementAttempt.status,'completed');assert.equal(r.supplementalCandidates.length,1);assert.equal(r.supplementalCandidates[0].sourceReview.status,'not_reviewed');assert.equal(r.summary.scheduled,0);
});

test('explicit dated closure withholds a reviewed place on that day',()=>{
 const c={...card,kind:'place'};const r=reconcileEvidence(...fixture({c,findings:[open],context:'Mercat de les flors\nLloc: Rambla de la Llibertat\nClosure dates: 2027-01-02'}));assert.equal(r.summary.scheduled,0);assert.equal(r.activities[0].issues[0],'DIRECT_SCHEDULE_CONTRADICTION');
});
test('permit requirement blocks placement and public access alone does not create a fabricated window',()=>{
 const c={...card,kind:'place'};const prefix='Mercat de les flors\nLloc: Rambla de la Llibertat\nAccess: ';
 const restricted=reconcileEvidence(...fixture({c,findings:[open],context:prefix+'permit required'}));assert.equal(restricted.summary.scheduled,0);assert.ok(restricted.activities[0].issues.includes('ACCESS_PERMISSION_REVIEW_REQUIRED'));
 const publicOnly=reconcileEvidence(...fixture({c,context:prefix+'public access\nEntrance: North gate'}));assert.equal(publicOnly.summary.scheduled,0);assert.ok(!publicOnly.activities[0].missing.includes('OPENING_HOURS_OR_ACCESS'));assert.equal(publicOnly.canApprove,false);
});

test('direct dated closure remains excluded in the record used by later edits',()=>{
 const c={...card,kind:'place'};
 const r=reconcileEvidence(...fixture({c,findings:[open],context:'Mercat de les flors\nLloc: Rambla de la Llibertat\nClosure dates: 2027-01-02'}));
 assert.ok(r.activities[0].sourceReview.excludedDates.includes('2027-01-02'));
});

test('a newly reported CLOSED date never appears as a conditional alternative',()=>{
 const r=reconcileEvidence(...fixture({findings:[{...open,state:'closed'}]}));
 assert.equal(r.summary.scheduled,0);assert.deepEqual(r.alternatives,[]);assert.ok(r.activities[0].sourceReview.excludedDates.includes('2027-01-02'));
});
test('real HTML extraction through reconciliation preserves conflicting permit and closure evidence',async()=>{
 const c={...card,kind:'place'};const [saved]=fixture({c,findings:[open]});
 const html='<h2>Mercat de les Flors</h2><p>Lloc: Rambla de la Llibertat</p><p>Access: public access</p><p>Hours: 09:00–14:00</p><p>Access: permit required</p><p>Closure dates: 2027-01-02</p>';
 const inspection=await inspectSources(saved,{hosts:new Set(['example.org']),fetchPage:async u=>({url:u,html,retrievedAt:'2026-12-06T00:00:00Z'})});
 const r=reconcileEvidence(saved,inspection);const activity=r.activities[0];
 assert.equal(inspection.sourceRequests,1);assert.ok(activity.issues.includes('ACCESS_PERMISSION_REVIEW_REQUIRED'));assert.ok(activity.issues.includes('DIRECT_FIELD_CONFLICT'));assert.ok(activity.sourceReview.excludedDates.includes('2027-01-02'));assert.equal(r.summary.scheduled,0);assert.deepEqual(r.alternatives,[]);
});

test('exact reviewed window resolves a place with unknown original hours through actual reconciliation',()=>{
 const c={...card,kind:'place',calendar:{...card.calendar,type:'unknown',eligibleDates:[],openingStart:null,openingEnd:null}};
 const r=reconcileEvidence(...fixture({c,findings:[open],context:'Mercat de les flors\nLloc: Rambla de la Llibertat\nAccess: public access'}));
 assert.equal(r.summary.scheduled,1);assert.equal(r.summary.confirmed,0);assert.deepEqual(r.activities[0].planningWindows,{'2027-01-02':{start:'09:00',end:'14:00'}});assert.equal(r.activities[0].canApprove,false);
 const blocked=reconcileEvidence(...fixture({c,findings:[open],context:'Mercat de les flors\nLloc: Rambla de la Llibertat\nAccess: public access\nClosure dates: 2027-01-02'}));assert.equal(blocked.summary.scheduled,0);
});

async function daylightFixture({access='public access during daylight hours',entrance=true,registered=true,closure='',findings=[]}={}){
 const c={...card,name:'Forest park',place:'North valley',kind:'place',calendar:{...card.calendar,type:'unknown',eligibleDates:[],openingStart:null,openingEnd:null,weekdays:[],exceptionCheckPending:false}};
 const [saved]=fixture({c,findings});
 if(registered){
  const registry=sourceRegistryTemplate(input.destination);registry.languages=['en'];
  Object.assign(registry.categories.find(x=>x.category==='local_institutions'),{access:'public_review_allowed',basis:'synthetic',sources:[{id:'park',name:'Park authority',host:'example.org',pathPrefix:'/markets',language:'en',activityTypes:[],basis:'synthetic fixture'}]});
  saved.sourceRegistry=registry;
 }
 const html='<h2>Forest park</h2><p>Location: North valley</p><p>Access: '+access+'</p>'+(entrance?'<p>Entrance: North gate</p><p>Entrance coordinates: 41.98, 2.82</p>':'')+(closure?'<p>Closure dates: '+closure+'</p>':'');
 const inspection=await inspectSources(saved,{hosts:new Set(['example.org']),fetchPage:async u=>({url:u,html,retrievedAt:'2026-12-06T00:00:00Z'})});
 return reconcileEvidence(saved,inspection);
}
test('published public daylight access with exact entrance creates only a tentative daylight planning window',async()=>{
 const r=await daylightFixture({closure:'2027-01-02'}),a=r.activities[0];
 assert.equal(r.summary.scheduled,1);assert.equal(r.summary.confirmed,0);assert.equal(a.planningWindowBasis,'daylight_estimate');assert.deepEqual(a.planningEntrance,{name:'North gate',latitude:41.98,longitude:2.82});assert.deepEqual(Object.keys(a.planningWindows),['2027-01-01','2027-01-03']);assert.equal(a.planningWindows['2027-01-01'].start,'09:00');assert.ok(a.planningWindows['2027-01-01'].end<'18:00');assert.ok(a.sourceReview.excludedDates.includes('2027-01-02'));assert.equal(a.canApprove,false);
 assert.ok(r.preview.notes.some(x=>x.includes('ضوء النهار')));
});
test('general access without daylight evidence, unregistered source or absent entrance never creates a window',async()=>{
 for(const options of [{access:'public access'},{registered:false},{entrance:false},{access:'permit required'}]){
  const r=await daylightFixture(options);assert.equal(r.summary.scheduled,0);assert.equal(r.activities[0].planningWindowBasis,undefined);
 }
});

test('a researched fixed session keeps the reviewed exact window for the allocated schedule gate',()=>{
 const c={...card,date:'2027-01-02',start:'09:00',end:'09:30',calendar:{...card.calendar,type:'fixed',date:'2027-01-02',visitMinutes:30,openingStart:'09:00',openingEnd:'09:30'}};
 const r=reconcileEvidence(...fixture({c,findings:[{...open,end:'09:30'}],context:'Mercat de les flors\nLloc: Rambla de la Llibertat'}));
 assert.equal(r.summary.scheduled,1);assert.equal(r.activities[0].planningWindowBasis,'fixed_session');assert.deepEqual(r.activities[0].planningWindows,{'2027-01-02':{start:'09:00',end:'09:30'}});
});

test('supplemental discovery replay retains same candidate identities and planning without raw report',async()=>{
 const text='1) New Workshop — Studio — 2027-01-01 إلى 2027-01-03؛ 10:00–12:00. زيارة 30 دقيقة. SRC\n\nImportant notes\nRAW-SUPPLEMENT-MARKER';
 const pos=Array.from(text.slice(0,text.indexOf('SRC'))).length;
 const raw={status:'research_candidate',text,citationParts:[{text,annotations:[{url:'https://example.org/workshop',start_index:pos,end_index:pos+3}]}]};
 const stored=JSON.parse(JSON.stringify(projectDiscoveryCheckpoint(raw,input,{allowEmpty:true})));
 assert.ok(!JSON.stringify(stored).includes('RAW-SUPPLEMENT-MARKER'));
 const original=await unifiedResearch(...fixture(),{...offline,supplement:true,discoverer:async()=>raw});
 const restored=await unifiedResearch(...fixture(),{...offline,supplement:true,discoverer:async()=>stored});
 assert.equal(restored.supplementAttempt.status,'completed');
 assert.deepEqual(restored.supplementalCandidates,original.supplementalCandidates);
 assert.deepEqual(restored.summary,original.summary);
 assert.deepEqual(restored.preview.coverage,original.preview.coverage);
 assert.equal(restored.canApprove,false);
});

test('unified supplement reports selected profile ceilings even when provider fails',async()=>{
 for(const [profile,tools,tokens] of [['legacy',6,10000],['expanded_v1',10,16000]]){
  const calls=[];
  const result=await unifiedResearch(...fixture(),{...offline,supplement:true,modelBudgetProfile:profile,discoverer:async(b,o)=>{calls.push(o);throw new Error('synthetic failure')}});
  assert.equal(result.supplementAttempt.status,'failed');
  assert.equal(result.supplementAttempt.maxToolCalls,tools);
  assert.equal(result.supplementAttempt.maxOutputTokens,tokens);
  assert.equal(calls.length,1);
  assert.equal(calls[0].modelBudgetProfile??'legacy',profile);
 }
});

const scopedHours='Mercat de les flors\nLloc: Rambla de la Llibertat\nDates: Dissabtes\nHorari: ';
test('overlapping flexible hours retain a visit inside the common window in the actual schedule',()=>{
 const result=reconcileEvidence(...fixture({findings:[open],context:scopedHours+'10:00–13:00'}));
 assert.equal(result.summary.scheduled,1);
 assert.deepEqual(result.activities[0].planningWindows,{'2027-01-02':{start:'10:00',end:'13:00'}});
 const visit=result.preview.trip.days.flatMap(d=>d.activities).find(a=>a.id===card.id);
 assert.ok(visit.start>=600&&visit.start+visit.duration<=780);
 assert.equal(result.canApprove,false);
});
test('narrowed flexible window honors last admission with the full visit duration',()=>{
 const result=reconcileEvidence(...fixture({findings:[open],context:scopedHours+'10:00–13:00\nLast admission: 11:00'}));
 assert.equal(result.summary.scheduled,1);
 assert.deepEqual(result.activities[0].planningWindows,{'2027-01-02':{start:'10:00',end:'11:30'}});
 const visit=result.preview.trip.days.flatMap(d=>d.activities).find(a=>a.id===card.id);
 assert.ok(visit.start<=660&&visit.start+visit.duration<=690);
});
test('disjoint hours, insufficient duration, ambiguous admission, and mismatched venue remain withheld',()=>{
 for(const context of [scopedHours+'15:00–17:00',scopedHours+'13:45–14:00',scopedHours+'10:00–13:00\nLast admission: check locally',scopedHours.replace('Rambla de la Llibertat','Other branch')+'10:00–13:00',scopedHours+'10:00–13:00\nClosure dates: 2027-01-02']){
  const result=reconcileEvidence(...fixture({findings:[open],context}));
  assert.equal(result.summary.scheduled,0,context);
 }
});
test('fixed session is not shifted into an overlapping opening window',()=>{
 const c={...card,date:'2027-01-02',start:'09:00',end:'09:30',calendar:{...card.calendar,type:'fixed',date:'2027-01-02',openingStart:'09:00',openingEnd:'09:30'}};
 const result=reconcileEvidence(...fixture({c,findings:[{...open,end:'09:30'}],context:scopedHours+'09:15–10:00'}));
 assert.equal(result.summary.scheduled,0);
});
