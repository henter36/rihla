import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeActivities} from '../server/research-plan.mjs';
import {prioritizeResearchCandidates} from '../server/research-candidate-priority.mjs';
const input={destination:'Synthetic',startDate:'2027-01-01',endDate:'2027-01-02',preferences:'family'};
function fixture(){
 const activities=[],segments=[];
 for(let i=0;i<13;i++){
  const date=i===12?input.endDate:input.startDate,name='Festival '+i,place='Venue '+i;
  const quote=name+' at '+place+' '+date+' 10:00 11:00',evidenceId='e'+i;
  activities.push({evidenceId,quote,name,place,description:'Local event',kind:'event',date,start:'10:00',end:'11:00'});
  segments.push({id:evidenceId,excerpt:quote,url:'https://example.org/'+i,title:name});
 }
 return {activities,segments};
}
test('candidate thirteen covering a neglected day survives the inherited review cap',()=>{
 const {activities,segments}=fixture();
 const r=normalizeActivities({activities},segments,input);
 assert.equal(r.cards.length,12);
 assert.equal(r.cards.at(-1).id,'activity-13');
 assert.equal(r.cards.at(-1).calendar.eligibleDates[0],input.endDate);
 assert.deepEqual(r.rejections,[{index:11,reason:'CANDIDATE_NOT_SELECTED_FOR_REVIEW'}]);
 assert.equal(r.cards.at(-1).verification,'independent_source_check_pending');
});
test('no reordering or truncation if all candidates fit',()=>{
 const {activities,segments}=fixture();
 const r=normalizeActivities({activities:activities.slice(0,4)},segments,input);
 assert.deepEqual(r.cards.map(c=>c.id),['activity-1','activity-2','activity-3','activity-4']);
 assert.equal(r.rejected,0);
 assert.deepEqual(prioritizeResearchCandidates(r.cards,12),r.cards);
});
test('unsupported opening hours cannot outrank a supported window to cover a day',()=>{
 const {activities,segments}=fixture();
 activities[12].start='15:00';
 const r=normalizeActivities({activities},segments,input);
 assert.equal(r.cards.some(c=>c.id==='activity-13'),false);
 assert.equal(r.rejections[0].reason,'CANDIDATE_NOT_SELECTED_FOR_REVIEW');
});
