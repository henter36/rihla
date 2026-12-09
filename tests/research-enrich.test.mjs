import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReview,applyReview,enrichResearch,projectReviewCheckpoint} from '../server/research-enrich.mjs';
const input={destination:'Girona',startDate:'2027-01-01',endDate:'2027-01-03',preferences:'family',planning:{basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200}};
const card={id:'activity-1',name:'Market',place:'Square',kind:'event',description:'market',date:null,start:null,end:null,priceText:null,bookingUrl:null,sources:[{url:'https://example.org/old'}],calendar:{type:'range',visitMinutes:30,excludedDates:['2027-01-01'],eligibleDates:['2027-01-02','2027-01-03'],openingStart:'09:00',openingEnd:'15:00',exceptionCheckPending:true,warnings:[]}};
function report(lines){const text=lines.map((s,i)=>(i+1)+') '+s+' SRC'+i).join('\n\n');const annotations=[...text.matchAll(/SRC\d+/g)].map(m=>({url:'https://example.org/'+m[0],start_index:m.index,end_index:m.index+m[0].length}));return {status:'research_candidate',text,citationParts:[{text,annotations}],sources:annotations.map(a=>({url:a.url})),checkedAt:'2026-12-04T00:00:00Z',searchCalls:1}}
const baseline={cards:[card]},line=(d,s)=>'activity-1 — Market — Square — '+d+' — '+s;
const offline={env:{},fetcher:async()=>{throw Error('real fetch prohibited')}};
test('review requires cited block, exact identity, and valid date/hours',()=>{const r=parseReview(report([line('2027-01-02','OPEN 10:00–12:00'),line('2027-01-04','OPEN 10:00–12:00'),'activity-1 — Other — Square — 2027-01-02 — OPEN 09:00–12:00',line('2027-01-03','OPEN 25:00–26:00')]),[card],input);assert.equal(r.findings.length,1);assert.equal(r.rejected.length,3);assert.equal(r.findings[0].status,'source_review_candidate')});
test('contradictions and previously reported closures cannot be overridden',()=>{const r=parseReview(report([line('2027-01-01','OPEN 09:00–12:00'),line('2027-01-02','OPEN 10:00–12:00'),line('2027-01-02','CLOSED')]),[card],input);const v=applyReview([card],r.findings);assert.deepEqual(v.reviewed[0].sourceReview.conflicts,['2027-01-01','2027-01-02']);assert.equal(v.planningCards.length,0)});
test('date windows preserve original evidence and never upgrade organizer confirmation',()=>{const r=parseReview(report([line('2027-01-02','OPEN 10:00–12:00'),line('2027-01-03','OPEN 15:00–18:00')]),[card],input);const v=applyReview([card],r.findings);assert.equal(v.reviewed[0].sourceReview.independentOrganizerConfirmation,false);assert.equal(v.planningCards[0].calendar.dateWindows['2027-01-03'].start,'15:00');assert.equal(v.reviewed[0].calendar.exceptionCheckPending,true)});
test('bounded review and supplementary discovery keep new candidates outside timeline',async()=>{const calls=[];const result=await enrichResearch(input,baseline,{...offline,discoverer:async(b,o)=>{calls.push(o.profile);if(o.profile==='review')return report([line('2027-01-02','OPEN 10:00–12:00')]);assert.deepEqual(b.uncoveredDates,['2027-01-01','2027-01-02','2027-01-03']);return report(['New Workshop — Studio — 2027-01-01 إلى 2027-01-03؛ 10:00–12:00. زيارة 30 دقيقة.'])}});assert.deepEqual(calls,['review','supplement']);assert.equal(result.preview.coverage.scheduledActivities,1);assert.equal(result.preview.trip.days[1].activities[0].start,600);assert.equal(result.supplementalCandidates.length,1);assert.equal(result.supplementalCandidates[0].sourceReview.status,'not_reviewed');assert.equal(result.canApprove,false)});
test('failed review preserves candidates and triggers no repeat or supplementation',async()=>{let calls=0;const r=await enrichResearch(input,baseline,{...offline,discoverer:async()=>{calls++;throw Object.assign(Error('failure'),{code:'UNSOURCED_RESULT'})}});assert.equal(calls,1);assert.equal(r.errors[0].code,'UNSOURCED_RESULT');assert.equal(r.cards.length,1);assert.equal(r.preview.coverage.scheduledActivities,0)});
test('review window outside stated event season cannot enter preview',()=>{const bounded={...card,calendar:{...card.calendar,dateFrom:'2027-01-02',dateTo:'2027-01-02'}};const r=parseReview(report([line('2027-01-03','OPEN 09:00–12:00')]),[bounded],input);assert.equal(applyReview([bounded],r.findings).planningCards.length,0)});

test('one short visit on every day still triggers a single targeted supplementary search',async()=>{
 const all=[1,2,3].map((n,i)=>({...card,id:'activity-'+n,name:'Market '+n,calendar:{...card.calendar,excludedDates:[],visitMinutes:30}}));
 const lines=all.map((c,i)=>c.id+' — '+c.name+' — Square — 2027-01-0'+(i+1)+' — OPEN 10:00–12:00');
 const calls=[];
 const r=await enrichResearch(input,{cards:all},{...offline,discoverer:async(b,o)=>{calls.push(o.profile);if(o.profile==='review')return report(lines);assert.deepEqual(b.uncoveredDates,['2027-01-01','2027-01-02','2027-01-03']);assert.equal(b.coverageGaps[0].additionalActivityMinutes,150);return report(['New Workshop — Studio — 2027-01-01 إلى 2027-01-03؛ 10:00–12:00. زيارة 30 دقيقة.'])}});
 assert.equal(r.preview.coverage.daysWithActivities,3);assert.equal(r.preview.coverageQuality.undercoveredDates.length,3);assert.deepEqual(calls,['review','supplement']);
});
test('compound season-uncertain identity remains outside the timeline',()=>{const c={...card,name:'Market / Winter attractions',description:'ممكن وجود حلبة تزلج'};const r=parseReview(report(['activity-1 — '+c.name+' — Square — 2027-01-02 — OPEN 10:00–12:00']),[c],input);const v=applyReview([c],r.findings);assert.equal(v.reviewed[0].sourceReview.identityReviewRequired,true);assert.equal(v.planningCards.length,0)});
test('weekly rule contradiction is not silently accepted',()=>{const c={...card,calendar:{...card.calendar,type:'weekly',weekdays:[6],excludedDates:[]}};const r=parseReview(report([line('2027-01-03','OPEN 10:00–12:00')]),[c],input);assert.deepEqual(applyReview([c],r.findings).reviewed[0].sourceReview.conflicts,['2027-01-03'])});
test('English final source notes cannot contaminate last review block',()=>{const r=report([line('2027-01-02','OPEN 10:00–12:00')]);const t=r.text+'\n\nNotes / how I used sources:\nOther source EXTRA';r.citationParts[0].text=t;r.citationParts[0].annotations.push({url:'https://example.org/unrelated',start_index:t.indexOf('EXTRA'),end_index:t.length});const v=parseReview(r,[card],input);assert.equal(v.findings.length,1);assert.equal(v.findings[0].sources.length,1);assert.ok(!v.findings[0].evidence.includes('Other source'))});

test('supplementary activity IDs are accepted only when identity exactly matches',()=>{
 const c={...card,id:'unified-supplement-1'};
 const line='unified-supplement-1 — Market — Square — 2027-01-02 — OPEN 10:00–12:00';
 const r=parseReview(report([line]),[c],input);
 assert.equal(r.findings.length,1);
 assert.equal(r.findings[0].activityId,c.id);
 const other=parseReview(report([line.replace('Market','Other')]),[c],input);
 assert.equal(other.findings.length,0);
});

test('exact reviewed dates resolve an unknown permanent place without inventing recurring hours',()=>{
 const c={...card,kind:'place',calendar:{...card.calendar,type:'unknown',eligibleDates:[],openingStart:null,openingEnd:null}};
 const observations=parseReview(report([line('2027-01-02','OPEN 10:00–12:00')]),[c],input).findings;
 const result=applyReview([c],observations);assert.equal(result.reviewed[0].calendar.type,'unknown');assert.equal(result.reviewed[0].sourceReview.independentOrganizerConfirmation,false);
 assert.equal(result.planningCards[0].calendar.type,'range');assert.deepEqual(result.planningCards[0].calendar.dateWindows,{'2027-01-02':{start:'10:00',end:'12:00'}});
 assert.equal(applyReview([{...c,kind:'event'}],observations).planningCards.length,0);
 assert.equal(applyReview([c],[]).planningCards.length,0);
 const closed=parseReview(report([line('2027-01-02','CLOSED')]),[c],input).findings;
 assert.equal(applyReview([c],[...observations,...closed]).planningCards.length,0);
});

test('structured review replay preserves conflicting and unknown observations without raw provider output',async()=>{
 const raw=report([line('2027-01-01','CLOSED'),line('2027-01-02','OPEN 10:00–12:00'),line('2027-01-02','CLOSED'),line('2027-01-03','UNKNOWN'),'activity-1 — Other — Square — 2027-01-03 — CLOSED']);
 raw.raw={secret:'RAW-PROVIDER-MARKER'};
 const stored=JSON.parse(JSON.stringify(projectReviewCheckpoint(raw,[card],input)));
 assert.equal(stored.text,undefined);assert.equal(stored.citationParts,undefined);
 assert.ok(!JSON.stringify(stored).includes('RAW-PROVIDER-MARKER'));
 assert.deepEqual(parseReview(stored,[card],input),parseReview(raw,[card],input));
 const original=await enrichResearch(input,baseline,{...offline,allowSupplement:false,discoverer:async()=>raw});
 const replay=await enrichResearch(input,baseline,{...offline,allowSupplement:false,discoverer:async()=>stored});
 assert.deepEqual(replay.cards,original.cards);
 assert.deepEqual(replay.preview.coverage,original.preview.coverage);
 assert.deepEqual(replay.reviewRejected,original.reviewRejected);
 assert.equal(replay.canApprove,false);
 assert.throws(()=>parseReview(stored,[{...card,place:'Different'}],input),{code:'INVALID_REVIEW_CHECKPOINT'});
 assert.throws(()=>parseReview(stored,[card],{...input,endDate:'2027-01-04'}),{code:'INVALID_REVIEW_CHECKPOINT'});
});

test('review and supplement attempt metadata matches each selected model profile',async()=>{
 for(const [profile,expected] of [['legacy',[[8,12000],[6,10000]]],['expanded_v1',[[12,18000],[10,16000]]]]){
  const calls=[];
  const result=await enrichResearch(input,baseline,{...offline,modelBudgetProfile:profile,discoverer:async(b,o)=>{
   calls.push(o);return o.profile==='review'?report([line('2027-01-02','OPEN 10:00–12:00')]):report(['New Workshop — Studio — 2027-01-01 إلى 2027-01-03؛ 10:00–12:00. زيارة 30 دقيقة.']);
  }});
  assert.deepEqual(result.attempts.map(a=>[a.maxToolCalls,a.maxOutputTokens]),expected);
  assert.deepEqual(calls.map(o=>o.modelBudgetProfile??'legacy'),[profile,profile]);
  assert.equal(result.budget.maxAdditionalToolCalls,expected[0][0]+expected[1][0]);
  assert.equal(result.budget.maxAdditionalOutputTokens,expected[0][1]+expected[1][1]);
 }
});
