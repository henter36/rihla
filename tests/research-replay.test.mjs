import test from 'node:test';
import assert from 'node:assert/strict';
import {restoreSupplement,nextSupplementId,venueNeedsResolution} from '../server/research-replay.mjs';
import {extractLocal} from '../server/research-local.mjs';
import {normalizeActivities} from '../server/research-plan.mjs';
import {reconcileEvidence,unifiedResearch} from '../server/research-unified.mjs';
const input={destination:'Girona',startDate:'2027-01-01',endDate:'2027-01-03',preferences:'family',planning:{basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200}};
const url='https://example.org/event';
const candidate={id:'unified-supplement-1',name:'Workshop',place:'Studio',kind:'event',description:'Workshop',date:null,start:null,end:null,priceText:null,bookingUrl:null,sources:[{url}],calendar:{type:'unknown',eligibleDates:[],excludedDates:[],visitMinutes:null,warnings:[]},sourceReview:{status:'review_candidate',observations:[{date:'2027-01-02',state:'open'}]}};
const original={input,result:{cards:[],supplementalCandidates:[]}};
const prior={input,result:{status:'unified_historical_draft',supplementalCandidates:[candidate],supplementAttempt:{status:'completed'}}};
const inspection={status:'direct_source_inspection',pages:[]};
test('matching replay preserves supplement and removes unreviewed window claims',()=>{const x=restoreSupplement(original,prior);assert.equal(x.result.supplementalCandidates.length,1);assert.equal(x.result.supplementalCandidates[0].sourceReview.status,'not_reviewed');assert.equal(original.result.supplementalCandidates.length,0);assert.equal(x.previousSupplement.attempt.status,'completed')});
test('different trip or duplicated candidates do not leak into replay',()=>{assert.equal(restoreSupplement(original,{...prior,input:{...input,destination:'Other'}}),original);const x=restoreSupplement(restoreSupplement(original,prior),prior);assert.equal(x.result.supplementalCandidates.length,1);assert.equal(nextSupplementId(x.result.supplementalCandidates),'unified-supplement-2')});
test('restored candidate enters reconciliation and remains unscheduled pending review',()=>{const x=reconcileEvidence(restoreSupplement(original,prior),inspection);assert.equal(x.summary.candidates,1);assert.equal(x.summary.supplementalCandidates,1);assert.equal(x.activities[0].id,candidate.id);assert.equal(x.summary.scheduled,0);assert.equal(x.canApprove,false)});
test('prior completed supplement prevents accidental paid repetition',async()=>{let n=0;const x=await unifiedResearch(restoreSupplement(original,prior),inspection,{supplement:true,env:{},fetcher:async()=>{},discoverer:async()=>{n++;throw Error('unexpected')}});assert.equal(n,0);assert.equal(x.providerRequests,0);assert.equal(x.supplementAttempt.code,'SAVED_SUPPLEMENT_REUSED')});
test('generic guided tour label is not a venue',()=>{assert.equal(venueNeedsResolution('Visita guiada'),true);const x=reconcileEvidence(restoreSupplement(original,{...prior,result:{...prior.result,supplementalCandidates:[{...candidate,place:'Visita guiada'}]}}),inspection);assert.ok(x.activities[0].issues.includes('VENUE_IDENTITY_REQUIRED'));assert.equal(x.summary.scheduled,0)});
test('explicit FIXED header yields literal date and event interval but not confirmed booking',()=>{const seg={id:'e1',url,excerpt:'1) Workshop — Studio — FIXED 2027-01-02 10:00–11:00'};const x=normalizeActivities(extractLocal([seg]),[seg],input);assert.equal(x.cards.length,1);assert.equal(x.cards[0].date,'2027-01-02');assert.equal(x.cards[0].calendar.visitMinutes,60);assert.equal(x.cards[0].verification,'independent_source_check_pending')});
test('uncertain or casual date does not become a fixed event',()=>{for(const schedule of ['2027-01-02 10:00–11:00','FIXED 2027-01-02 10:00–11:00 محتمل']){const seg={id:'e1',url,excerpt:'1) Workshop — Studio — '+schedule};assert.equal(extractLocal([seg]).activities[0].scheduleType,'unknown')}});

test('repeated skipped replay preserves completed attempt across subsequent runs',()=>{
 const skipped={input,result:{...prior.result,supplementAttempt:{status:'skipped',code:'SAVED_SUPPLEMENT_REUSED'},previousSupplementAttempt:{status:'completed'}}};
 const restored=restoreSupplement(original,skipped);
 assert.equal(restored.previousSupplement.attempt.status,'completed');
 assert.equal(restored.result.supplementalCandidates.length,1);
});
