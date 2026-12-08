import test from 'node:test';
import assert from 'node:assert/strict';
import {assertRecoveredReview,assertRecoveredInspection} from '../server/generation-recovery-evidence.mjs';
import {projectReviewCheckpoint} from '../server/research-enrich.mjs';
const url='https://agenda.example.org/event',hosts=new Set(['agenda.example.org']);
const card={id:'activity-1',name:'Market',place:'Square',sources:[{url}]};
const input={destination:'City',startDate:'2027-01-01',endDate:'2027-01-02',preferences:'family'};
test('recovered review binds candidate identity and rejects observations for an unrelated activity',()=>{
 const report=projectReviewCheckpoint({status:'research_candidate',citationParts:[],sources:[]},[card],input);
 assert.doesNotThrow(()=>assertRecoveredReview(report,[card],input));
 assert.throws(()=>assertRecoveredReview(report,[{...card,place:'Other'}],input),{code:'INVALID_REVIEW_CHECKPOINT'});
 report.findings=[{activityId:'other',date:input.startDate,state:'closed',start:null,end:null,status:'source_review_candidate'}];
 assert.throws(()=>assertRecoveredReview(report,[card],input),{code:'STAGE_REQUIRES_REVIEW'});
});
test('recovered inspection must still be attributed to exact candidates and selected URLs',()=>{
 const saved={input,result:{cards:[card]}},options={hosts,maxPages:1,onlyUrls:[url]};
 const evidence={sourceRequests:1,pages:[{url,status:'retrieved',activities:[{activityId:card.id,matchedEvents:[{name:card.name,place:card.place,bookingConfirmed:false}]}]}]};
 assert.doesNotThrow(()=>assertRecoveredInspection(evidence,saved,options));
 assert.throws(()=>assertRecoveredInspection(evidence,saved,{...options,onlyUrls:[]}),{code:'STAGE_REQUIRES_REVIEW'});
 assert.throws(()=>assertRecoveredInspection(evidence,{input,result:{cards:[{...card,id:'other'}]}},options),{code:'STAGE_REQUIRES_REVIEW'});
 assert.throws(()=>assertRecoveredInspection(evidence,{input,result:{cards:[{...card,place:'Other'}]}},options),{code:'STAGE_REQUIRES_REVIEW'});
 assert.throws(()=>assertRecoveredInspection(evidence,{input,result:{cards:[{...card,sources:[]}]}},options),{code:'STAGE_REQUIRES_REVIEW'});
});
