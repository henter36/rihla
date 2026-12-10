import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeGeneration,assembleItinerary} from '../server/itinerary-planner.mjs';
import {projectModelFirstCheckpoint} from '../server/research-model-first-checkpoint.mjs';
import {structuredDiscoveryIdentity} from '../server/research-model-first-definition.mjs';
import {retainedScheduleHints} from '../server/research-model-schedule-proposals.mjs';
import {previewPrivateEdit} from '../server/private-edits.mjs';

const dates=['2027-01-02','2027-01-03','2027-01-04'];
const now=Date.parse('2027-01-01T00:00:00Z');
const input=normalizeGeneration({requestId:'11111111-1111-4111-8111-111111111111',destination:'Synthetic City',startDate:dates[0],endDate:dates[2],planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date:dates[0],title:'Protected appointment',place:'Private venue',start:840,duration:30}],consent:true},{now});
const definition=structuredDiscoveryIdentity(3);
const url='https://agenda.example.org/fixture';
const specs=[{name:'Museum',place:'Venue A',date:dates[0],start:660},{name:'Market',place:'Venue B',date:dates[1],start:720},{name:'Park',place:'Venue C',date:dates[1],start:660}];
function response(){
 const activities=specs.map(s=>({name:s.name,place:s.place,kind:'place',description:'Synthetic candidate',quote:s.name+' — '+s.place+' — daily 09:00–17:00 — 60 minutes',date:null,start:'09:00',end:'17:00',priceText:null,bookingUrl:null,scheduleType:'daily',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:60,dateEvidence:null,hoursEvidence:'09:00–17:00',recurrenceEvidence:'daily',durationEvidence:'60 minutes',exclusionsEvidence:null,sourceUrl:url,visitProposal:null,scheduleProposal:{date:s.date,start:s.start}}));
 const text=JSON.stringify({schemaVersion:3,activities});
 const annotations=activities.map(a=>{
  const start=Array.from(text.slice(0,text.indexOf(JSON.stringify(a.quote)))).length;
  return {type:'url_citation',url,start_index:start+1,end_index:start+2};
 });
 return {status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url}]}},{type:'message',content:[{type:'output_text',text,annotations}]}]};
}
const checkpoint=projectModelFirstCheckpoint(response(),input.discoveryInput,{modelFirstDefinition:definition});
const state={input:input.discoveryInput,stages:{'provider:discovery':{value:checkpoint}}};
// Explicit simulated post-review evidence. No real city or external source is
// claimed. The park is eligible only on day three, overriding its model hint.
function reviewed(){
 return checkpoint.cards.map(c=>{
  const index=specs.findIndex(s=>s.name===c.name);
  assert.ok(index>=0);
  const date=dates[index];
  return {id:c.id,name:c.name,place:c.place,status:'tentative_review_window',planningVisitMinutes:60,planningWindows:{[date]:{start:'10:00',end:'16:00'}},sourceReview:{eligibleDates:[date],excludedDates:index===2?[dates[1]]:[],conflicts:[]},issues:[],fields:[{field:'venue',value:c.place,url}]};
 });
}
const activity=(preview,name)=>preview.trip.days.flatMap(d=>d.activities.map(a=>({...a,date:d.date}))).find(a=>a.title===name);
test('three-day V3 versus baseline: same reviewed visits, exact fixed booking and no visit on closed day',()=>{
 const records=reviewed(),result={activities:records,preview:{trip:{days:[]}}};
 const hints=retainedScheduleHints(state,records);
 assert.equal(hints.size,3);
 const baseline=assembleItinerary(input,result);
 const model=assembleItinerary(input,result,{modelScheduleHints:hints});
 assert.equal(baseline.coverage.daysWithActivities,3);
 assert.equal(model.coverage.daysWithActivities,3);
 assert.equal(model.coverage.scheduledActivities,4);
 assert.equal(model.withheld.length,0);
 assert.equal(model.canApprove,false);
 assert.equal(model.allocationStrategy,'model_schedule_hint');
 assert.deepEqual(model.trip.days.flatMap(d=>d.activities.map(a=>a.id)).sort(),baseline.trip.days.flatMap(d=>d.activities.map(a=>a.id)).sort());
 assert.equal(activity(model,'Museum').start,660);
 assert.equal(activity(model,'Market').start,720);
 assert.equal(activity(model,'Park').date,dates[2]);
 assert.deepEqual(activity(model,'Protected appointment'),activity(baseline,'Protected appointment'));
 assert.deepEqual(model.initialModelTimingAudit,{revision:1,retained:3,considered:3,baselineMatched:0,finalMatched:2,adopted:true});
 assert.ok(model.daySummaries.flatMap(d=>d.timeline).every(t=>t.verified===false));
});
test('identity replacement and unreviewed dates cannot inherit a schedule hint or bypass edit protection',()=>{
 const records=reviewed(),park=records.find(c=>c.name==='Park');
 const modified=records.map(c=>c.id===park.id?{...c,place:'Different venue'}:c);
 assert.equal(retainedScheduleHints(state,modified).has(park.id),false);
 const draft=assembleItinerary(input,{activities:records},{modelScheduleHints:retainedScheduleHints(state,records)});
 assert.throws(()=>previewPrivateEdit(draft.trip,{kind:'move',baseRevision:1,activityId:park.id,dayId:'d2',start:660},{now,records}),{code:'EDIT_DATE_EVIDENCE_REQUIRED'});
 assert.throws(()=>previewPrivateEdit(draft.trip,{kind:'remove',baseRevision:1,activityId:'user-fixed-1'},{now,records}),{code:'EDIT_PROTECTED_ACTIVITY'});
 assert.throws(()=>previewPrivateEdit(draft.trip,{kind:'remove',baseRevision:0,activityId:park.id},{now,records}),{code:'EDIT_REVISION_CONFLICT'});
 assert.equal(activity(draft,'Park').date,dates[2]);
});
