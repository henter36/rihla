import test from 'node:test';
import assert from 'node:assert/strict';
import {criticalReviewTargets,applyCriticalReview} from '../server/research-critical-review.mjs';
import {applyReview} from '../server/research-enrich.mjs';
const input={destination:'Girona',startDate:'2027-01-01',endDate:'2027-01-03'};
const card={id:'activity-1',name:'Market',place:'Square',calendar:{type:'weekly',weekdays:[6],visitMinutes:30},sourceReview:{observations:[{activityId:'activity-1',date:'2027-01-02',state:'unknown'}]}};
const saved={input,result:{cards:[card],supplementalCandidates:[]}};
function report(line){
 const text='1) '+line+' SRC',i=text.indexOf('SRC');
 return {status:'research_candidate',text,citationParts:[{text,annotations:[{url:'https://example.org/official',start_index:i,end_index:i+3}]}]};
}
const line='activity-1 — Market — Square — 2027-01-02 — OPEN 10:00–12:00';
const target=[{id:card.id}];
test('only pending date window targets are searched, not unrelated or closed candidates',()=>{
 const d={candidates:[{activityId:card.id,target:{name:'Mercat'}}]};
 const result={activities:[{id:card.id,status:'pending',issues:['DATE_SPECIFIC_WINDOW_REQUIRED']}]};
 assert.equal(criticalReviewTargets(saved,result,d)[0].originalName,'Mercat');
 result.activities[0].issues=['STRUCTURED_SESSION_CLOSURE_REVIEW'];
 assert.deepEqual(criticalReviewTargets(saved,result,d),[]);
});
test('new exact cited window resolves unknown without mutating prior evidence or confirming availability',()=>{
 const before=JSON.stringify(saved),r=applyCriticalReview(saved,target,report(line));
 assert.equal(r.findings,1);assert.equal(JSON.stringify(saved),before);
 const observations=r.saved.result.cards[0].sourceReview.observations;
 assert.equal(observations.length,1);assert.equal(observations[0].state,'open');
 assert.equal(applyReview([card],observations).reviewed[0].sourceReview.independentOrganizerConfirmation,false);
});
test('new OPEN cannot erase earlier explicit CLOSED and wrong identity is rejected',()=>{
 const prior={...saved,result:{cards:[{...card,sourceReview:{observations:[{activityId:card.id,date:'2027-01-02',state:'closed'}]}}]}};
 const r=applyCriticalReview(prior,target,report(line));
 const obs=r.saved.result.cards[0].sourceReview.observations;
 assert.deepEqual(obs.map(o=>o.state),['closed','open']);
 assert.deepEqual(applyReview([card],obs).reviewed[0].sourceReview.conflicts,['2027-01-02']);
 assert.equal(applyCriticalReview(saved,target,report(line.replace('Market','Other'))).findings,0);
});
