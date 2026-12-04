import test from 'node:test';
import assert from 'node:assert/strict';
import {scheduleFlexibleCards} from '../server/research-scheduling.mjs';
import {activityPolicy} from '../server/research-activity-preferences.mjs';
import {normalizeGeneration,assembleItinerary} from '../server/itinerary-planner.mjs';
const dates=['2027-01-02','2027-01-03','2027-01-04'];
const day=(date,i)=>({id:'d'+(i+1),date,start:540,end:720,activities:[]});
const candidate=(id,dateList,start='09:00',end='12:00',duration=60,name=id)=>({id,name,place:'Venue '+id,calendar:{type:'range',eligibleDates:dateList,dateWindows:Object.fromEntries(dateList.map(d=>[d,{start,end}])),openingStart:start,openingEnd:end,visitMinutes:duration,warnings:[],exceptionCheckPending:false}});
const ids=ds=>ds.map(d=>d.activities.map(a=>a.id));
test('scarce dates are allocated before wide dates; preference and daily capacity remain binding',()=>{
 const ds=dates.map(day),cards=[candidate('wide',dates,'09:00','12:00',60,'Preferred park'),candidate('rare',[dates[0]],'09:00','10:00'),candidate('third',[dates[2]],'10:00','11:00')];
 const policy=activityPolicy(cards,{interests:['nature'],maxDailyActivities:1});
 const r=scheduleFlexibleCards(cards,ds,{policy});
 assert.equal(r.strategy,'constraint_first');assert.deepEqual(ids(ds),[['rare'],['wide'],['third']]);
 assert.equal(r.withheld.length,0);assert.equal(r.daysCovered,3);
});
test('narrow windows and fixed appointments stay exact; all gaps and windows respected',()=>{
 const ds=[day(dates[0],0)];ds[0].end=960;
 const fixed={id:'user-fixed-1',title:'Appointment',place:'Private',start:780,duration:60,earliest:780,latest:840,fixed:true};
 ds[0].activities.push(fixed);const original=structuredClone(fixed);
 const cards=[candidate('wide',[dates[0]],'09:00','16:00',60),candidate('narrow',[dates[0]],'09:00','10:00',60)];
 const r=scheduleFlexibleCards(cards,ds,{gapMinutes:45});
 assert.equal(r.scheduledIds.length,2);assert.deepEqual(ds[0].activities.find(a=>a.fixed),original);
 assert.equal(ds[0].activities[0].id,'narrow');
 for(const [i,a] of ds[0].activities.entries()){
  assert.ok(a.start>=a.earliest&&a.start+a.duration<=a.latest);
  if(i)assert.ok(a.start>=ds[0].activities[i-1].start+ds[0].activities[i-1].duration+45);
 }
});
test('excluded activities and closed dates cannot enter either proposed schedule',()=>{
 const ds=dates.map(day),cards=[candidate('excluded',dates),candidate('no-date',[]),candidate('short',[dates[0]],'09:00','09:30',60),candidate('ok',[dates[1]])];
 const policy=activityPolicy(cards,{excludedActivityIds:['excluded']});
 const r=scheduleFlexibleCards(cards,ds,{policy});
 assert.deepEqual(ids(ds),[[],['ok'],[]]);
 assert.equal(r.withheld.find(w=>w.id==='excluded').reason,'USER_EXCLUDED_ACTIVITY');
 assert.equal(r.withheld.length,3);
});
test('actual itinerary assembly protects existing appointments and chooses reviewed day-specific windows',()=>{
 const raw={requestId:'11111111-1111-4111-8111-111111111111',destination:'Synthetic City',startDate:dates[0],endDate:dates[2],planning:{basePlace:'Lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1020},fixedAppointments:[{date:dates[0],title:'Fixed appointment',place:'Private place',start:840,duration:60}],activityPreferences:{maxDailyActivities:2},consent:true};
 const make=(id,eligible,start,end)=>({id,name:'Activity '+id,place:'Venue '+id,status:'tentative_review_window',planningVisitMinutes:60,planningWindows:Object.fromEntries(eligible.map(date=>[date,{start,end}])),sourceReview:{eligibleDates:eligible,excludedDates:[],conflicts:[]},issues:[],fields:[{url:'https://example.org/event',field:'venue',value:'Venue '+id}]});
 const input=normalizeGeneration(raw,{now:Date.parse('2027-01-01T00:00:00Z')});
 const records=[make('broad',dates,'10:00','16:00'),make('rare',[dates[0]],'10:00','11:00'),make('other',[dates[2]],'12:00','13:00')];
 const result=assembleItinerary(input,{activities:records,preview:{trip:{days:[]}}});
 assert.equal(result.coverage.daysWithActivities,3);assert.equal(result.coverage.scheduledActivities,4);
 assert.ok(result.trip.days[0].activities.some(a=>a.id==='rare'));
 assert.equal(result.trip.days[0].activities.find(a=>a.fixed).start,840);
 assert.equal(result.withheld.length,0);assert.equal(result.canApprove,false);
 assert.ok(result.daySummaries.flatMap(d=>d.timeline).every(t=>t.verified===false));
});
