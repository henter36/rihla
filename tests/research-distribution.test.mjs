import test from 'node:test';
import assert from 'node:assert/strict';
import {redistributeDays} from '../server/research-distribution.mjs';
const dates=['2027-01-01','2027-01-02','2027-01-03'];
const activity=(id,start=540,duration=90,extra={})=>({id,title:id,place:id,start,duration,earliest:540,latest:1200,...extra});
const day=(i,activities)=>({id:'d'+i,date:dates[i],zone:'Europe/Madrid',start:540,end:1200,startPlace:'Hotel',endPlace:'Hotel',mode:'walk',activities});
const evidence=(a,allowed=dates,extra={})=>({id:a.id,place:a.place,status:'tentative_review_window',issues:[],planningWindows:Object.fromEntries(allowed.map(d=>[d,{start:'09:00',end:'20:00'}])),sourceReview:{eligibleDates:allowed,excludedDates:[],conflicts:[]},...extra});
const fixture=(days,records)=>({result:{preview:{trip:{id:'t',revision:1,days,routes:[{evidence:'verified'}]},unscheduled:[{id:'unknown',reason:'pending'}]},activities:records}});
test('flexible visit moves to empty eligible day without changing source or losing activities',()=>{
 const a=activity('A'),b=activity('B',630),saved=fixture([day(0,[a,b]),day(1,[])],[evidence(a),evidence(b)]),before=JSON.stringify(saved);
 const r=redistributeDays(saved);assert.equal(r.comparison.emptyDaysAfter,0);assert.equal(r.changes.length,1);assert.equal(r.proposedTrip.days.flatMap(d=>d.activities).length,2);assert.equal(r.canApprove,false);assert.equal(r.routeRequests,0);assert.deepEqual(r.proposedTrip.routes,[]);assert.equal(JSON.stringify(saved),before);assert.equal(r.unscheduled[0].id,'unknown');
});
test('fixed, booked and completed activities cannot move',()=>{
 const a=activity('A',540,60,{fixed:true}),b=activity('B',600,60,{bookingKey:'booking'}),c=activity('C',660,60,{completed:true});
 const r=redistributeDays(fixture([day(0,[a,b,c]),day(1,[])],[a,b,c].map(x=>evidence(x))));assert.equal(r.changes.length,0);assert.deepEqual(r.proposedTrip.days[0].activities,[a,b,c]);
});
test('target-date explicit window replaces previous day opening hours',()=>{
 const a=activity('A',540,60,{fixed:true}),b=activity('B',600,60);
 const e=evidence(b,[dates[0],dates[1]],{planningWindows:{[dates[0]]:{start:'09:00',end:'20:00'},[dates[1]]:{start:'15:00',end:'16:00'}}});
 const r=redistributeDays(fixture([day(0,[a,b]),day(1,[])],[evidence(a),e]));
 assert.equal(r.proposedTrip.days[1].activities[0].start,900);assert.equal(r.proposedTrip.days[1].activities[0].latest,960);
});
test('closure, conflict, missing reviewed window or mismatched place prevents a move',()=>{
 const a=activity('A',540,60,{fixed:true}),b=activity('B',600,60);
 for(const e of [evidence(b,dates,{sourceReview:{eligibleDates:dates,excludedDates:[dates[1]],conflicts:[]}}),evidence(b,dates,{sourceReview:{eligibleDates:dates,conflicts:[dates[1]]}}),evidence(b,dates,{planningWindows:{}}),evidence(b,dates,{place:'Other'}),evidence(b,[dates[0]]),evidence(b,dates,{status:'pending'})]){
  assert.equal(redistributeDays(fixture([day(0,[a,b]),day(1,[])],[evidence(a),e])).changes.length,0);
 }
});
test('cannot insert into too-short target window or overlap a fixed appointment',()=>{
 const a=activity('A',540,90,{fixed:true}),b=activity('B',630,90),c=activity('C',600,90,{fixed:true});
 const e=evidence(b,dates,{planningWindows:{[dates[1]]:{start:'10:00',end:'12:00'}}});
 assert.equal(redistributeDays(fixture([day(0,[a,b]),day(1,[c])],[evidence(a),e,evidence(c)])).changes.length,0);
});
test('old snapshots without reconciled windows do not infer eligible dates',()=>{
 const a=activity('A'),b=activity('B',630);const r=redistributeDays(fixture([day(0,[a,b]),day(1,[])],[evidence(a,dates,{planningWindows:undefined}),evidence(b,dates,{planningWindows:undefined})]));
 assert.equal(r.changes.length,0);assert.equal(r.excluded.length,2);
});
test('same-location grouping is a tie-breaker not a fabricated distance',()=>{
 const a=activity('A',540,90,{place:'Museum'}),b=activity('B',630,90,{place:'Park'}),c=activity('C',540,90,{place:'Museum'}),d=activity('D',630,90,{place:'Park'});
 const r=redistributeDays(fixture([day(0,[a,b]),day(1,[c,d])],[a,b,c,d].map(x=>evidence(x))));
 assert.equal(r.comparison.exactPlacePairsAfter,2);assert.equal(r.comparison.emptyDaysAfter,0);assert.equal(r.routeVerificationRequired,true);
});
test('overlapping baseline fails closed',()=>{
 const a=activity('A'),b=activity('B',550);assert.throws(()=>redistributeDays(fixture([day(0,[a,b])],[evidence(a),evidence(b)])),{code:'INVALID_OR_OVERLAPPING_BASELINE'});
});
test('different local zone cannot receive moved activity',()=>{
 const a=activity('A',540,60,{fixed:true}),b=activity('B',600,60);
 const r=redistributeDays(fixture([day(0,[a,b]),{...day(1,[]),zone:'Europe/London'}],[evidence(a),evidence(b)]));assert.equal(r.changes.length,0);
});
