import test from 'node:test';
import assert from 'node:assert/strict';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {projectTravelerAnswer} from '../server/reference-traveler-answer-projection.mjs';
import {dateComparison} from '../mobile/ui/date-comparison.cjs';

const trip={id:'private-trip',revision:3,requestId:'private-original'};
const request='private-conversion';
function fixture(){
 const context={origin:'الرياض',destination:'مدريد',startDate:'2027-06-10',endDate:'2027-06-12',
  travelerScenario:{returnCity:'الرياض'}};
 const raw=syntheticTravelerAnswer({model:'synthetic-only',text:{format:{name:'rihla_traveler_answer_v1'}},input:JSON.stringify(context)});
 const answer=JSON.parse(raw.output[0].content[0].text);
 const {view:proposed,review}=projectTravelerAnswer(answer,context);
 const previous=structuredClone(answer);
 previous.period={startDate:'2027-05-01',endDate:null};
 previous.outbound.selectedOption=previous.outbound.alternatives[0];
 previous.lodging[0].selectedOption=previous.lodging[0].options[1];
 return {status:'date_conversion_projected',source:{tripId:trip.id,baseRevision:trip.revision,requestId:trip.requestId},
  requestId:request,previous,proposed,review,acceptedEdits:[],canApprove:false,bookingExecuted:false};
}
const compare=result=>dateComparison(result,trip,request);

test('compare independent projections with actual stay and transport selections and local dates',()=>{
 const r=fixture(),stay=r.proposed.lodging[0];
 stay.options[0].room='غرفة عائلية';
 r.proposed.return.selectedOption.arrival='2027-06-13T01:20+03:00';
 const original=structuredClone(r),out=compare(r);
 assert.equal(out.status,'comparison');
 assert.match(out.saved.period,/1 مايو 2027.*غير محدد/);
 assert.match(out.suggested.period,/10 يونيو 2027.*12 يونيو 2027/);
 assert.match(out.saved.outbound,/ناقل تجريبي ب/);
 assert.match(out.suggested.outbound,/طيران.*ناقل تجريبي أ/);
 assert.match(out.suggested.return,/13 يونيو 2027.*01:20.*UTC\+03:00/);
 assert.match(out.saved.lodging[0],/مبيت تجريبي ب/);
 assert.match(out.suggested.lodging[0],/مبيت تجريبي أ.*غرفة عائلية/);
 assert.deepEqual(r,original);
 assert.equal(Object.hasOwn(out,'canApprove'),false);
});

test('do not infer a booking, a visit match or a missing day from the other version',()=>{
 const r=fixture();
 r.proposed.lodging[0].selectedOptionId=null;
 r.proposed.outbound=null;
 r.previous.return=null;
 r.proposed.days[0].schedule.push(structuredClone(r.proposed.days[0].schedule[0]));
 r.proposed.days[1].schedule=[];
 r.proposed.days[2].overnightCity=null;
 const {saved,suggested}=compare(r);
 assert.match(suggested.lodging[0],/خيار المبيت غير محدد/);
 assert.doesNotMatch(suggested.lodging[0],/مبيت تجريبي/);
 assert.equal(suggested.outbound,'غير محدد');
 assert.equal(saved.return,'غير محدد');
 assert.equal(suggested.days[0].entries.length,2);
 assert.equal(suggested.days[1].empty,true);
 assert.equal(suggested.days[2].overnight,'غير محدد');
 assert.equal(saved.days[1].entries.length,1);
});

test('history remains ordered and separate from the proposal, without raw evidence or internal identifiers',()=>{
 const r=fixture();
 const old={date:'2027-05-01',city:'مدريد',entry:{title:'متحف [برادو](https://example.org/private)',start:'10:00',end:'11:00',
  evidence:[{excerpt:'private-excerpt'}]}};
 const moved={...old,entry:{...old.entry,start:'11:00',end:'12:00'}};
 const replaced={...moved,entry:{...moved.entry,title:'الحديقة'}};
 r.acceptedEdits=[
  {kind:'move_activity',before:old,after:moved},
  {kind:'select_travel',before:null,after:{option:r.previous.outbound.selectedOption}},
  {kind:'select_lodging',before:null,after:{option:r.previous.lodging[0].selectedOption}},
  {kind:'replace_activity',before:moved,after:replaced},
  {kind:'remove_activity',before:replaced,after:null}];
 r.review.conflicts=[{code:'APPOINTMENT_TIME_CONFLICT',id:'private-id'}];
 r.review.unresolved=[{code:'TRAVEL_TIMING_UNRESOLVED',id:'private-id'}];
 const out=compare(r);
 assert.deepEqual(out.priorEdits.map(e=>e.label),['تغيير الوقت','اختيار السفر','اختيار المبيت','استبدال الزيارة','حذف الزيارة']);
 assert.match(out.priorEdits[0].before,/10:00.*متحف برادو/);
 assert.match(out.priorEdits[0].after,/11:00.*متحف برادو/);
 assert.match(out.priorEdits[1].after,/ناقل تجريبي ب/);
 assert.match(out.priorEdits[2].after,/مبيت تجريبي ب/);
 assert.equal(out.priorEdits[4].after,null);
 assert.match(out.conflicts[0],/تغيّر وقت الموعد الثابت/);
 assert.match(out.warnings[0],/أوقات السفر غير محسومة/);
 assert.deepEqual(out.suggested.unresolved,r.proposed.unresolved);
 assert.doesNotMatch(JSON.stringify(out),/private-|https?:|example.org/);
});

test('unrelated trip references, stale revisions, aliases and unavailable results yield no program',()=>{
 const r=fixture();
 for(const change of [{id:'other'},{revision:4},{requestId:'wrong'}]){
  const output=dateComparison(r,{...trip,...change},request);
  assert.equal(output.status,'mismatch');
  assert.equal(output.saved,undefined);
 }
 assert.equal(dateComparison(r,trip,'alias').status,'mismatch');
 assert.equal(compare({...r,source:null}).status,'mismatch');
 for(const change of [{status:'archive_missing'},{status:'original_only'},{proposed:null},{review:null},{acceptedEdits:null}]){
  const output=compare({...r,...change});
  assert.equal(output.status,'unavailable');
  assert.equal(output.suggested,undefined);
 }
});
