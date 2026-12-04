import test from 'node:test';
import assert from 'node:assert/strict';
import {geoManifest} from '../server/research-geo.mjs';
import {replanTemplate,prepareReplan,previewActiveReplan} from '../server/research-active-replan.mjs';
const now=Date.parse('2027-01-02T09:00:00Z'),date='2027-01-02';
const activity=(id,start,extra={})=>({id,title:id,place:id,start,duration:30,earliest:540,latest:1200,...extra});
function fixture(activities=[activity('A',540),activity('B',600),activity('C',720,{fixed:true})]){
 const saved={input:{destination:'City'},result:{preview:{trip:{id:'trip',revision:1,days:[{id:'d1',date,zone:'Europe/Madrid',mode:'walk',start:540,end:1200,startPlace:'Hotel',endPlace:'Hotel',activities}],routes:[]}}}};
 const m=geoManifest(saved),selection={fingerprint:m.fingerprint,places:Object.fromEntries(m.places.map(p=>[p.slot,{placeId:p.label,confirmed:true}]))};
 const state={...replanTemplate(saved,'d1'),capturedAt:new Date(now).toISOString(),readyAt:600,currentPlace:{label:'Current',placeId:'Current',confirmed:true}};
 if(state.activityStates.some(s=>s.id==='A'))state.activityStates.find(s=>s.id==='A').state='completed';
 return {saved,state,selection};
}
const basic={status:'provider_response',source:'Google Maps',durationMinutes:10,distanceMeters:700};
const run=(f,route=async()=>basic)=>previewActiveReplan(f.saved,f.state,f.selection,{now,route,env:{},fetcher:async()=>{throw Error('no network')}});
test('active preview uses explicitly confirmed current origin and preserves history and fixed appointment',async()=>{
 const f=fixture(),before=JSON.stringify(f),calls=[];
 const r=await run(f,async x=>{calls.push(x);return basic});
 assert.equal(calls[0].originPlaceId,'Current');assert.equal(calls[0].destinationPlaceId,'B');assert.equal(r.history[0].activity.id,'A');assert.equal(r.changes[0].proposedStart,615);assert.equal(r.routePreview.days[0].activities[1].proposedStart,720);assert.equal(r.canApprove,false);assert.equal(JSON.stringify(f),before)
});
test('stale captured position and wrong revision are rejected before routes',async()=>{const f=fixture();f.state.capturedAt='2027-01-02T08:00:00Z';await assert.rejects(run(f),{code:'REPLAN_STATE_STALE'});f.state.baseRevision=2;await assert.rejects(run(f),{code:'REPLAN_STATE_MISMATCH'})});
test('same revision with modified itinerary fails fingerprint',()=>{const f=fixture();f.saved.result.preview.trip.days[0].activities[1].duration=35;assert.throws(()=>prepareReplan(f.saved,f.state,f.selection,{now}),{code:'REPLAN_STATE_MISMATCH'})});
test('future fixed booking cannot be skipped or reported completed prematurely',async()=>{const f=fixture([activity('C',720,{bookingKey:'booking'})]);f.state.activityStates[0].state='skipped';await assert.rejects(run(f),{code:'PROTECTED_ACTIVITY_SKIP'});f.state.activityStates[0].state='completed';await assert.rejects(run(f),{code:'PROTECTED_ACTIVITY_NOT_STARTED'})});
test('history cannot jump over unresolved pending activity',async()=>{const f=fixture();f.state.activityStates[0].state='pending';f.state.activityStates[1].state='completed';await assert.rejects(run(f),{code:'ACTIVITY_STATES_NOT_PREFIX'})});
test('in-progress report waits until ready time without changing history',async()=>{const f=fixture();f.state.activityStates[1].state='in_progress';f.state.currentPlace={label:'B',placeId:'B',confirmed:true};f.state.readyAt=670;let first;const r=await run(f,async x=>{first??=x;return basic});assert.equal(r.departure,670);assert.equal(first.originPlaceId,'B');assert.equal(first.destinationPlaceId,'C');assert.equal(r.history[1].reportedState,'in_progress')});
test('already missed protected booking blocks before provider calls',async()=>{const f=fixture([activity('A',540),activity('B',570,{fixed:true})]);let calls=0;const r=await run(f,async()=>{calls++;return basic});assert.equal(calls,0);assert.equal(r.issues[0].code,'PROTECTED_APPOINTMENT_ALREADY_MISSED')});
test('late arrival at fixed booking stops downstream route calls',async()=>{const f=fixture([activity('A',540),activity('B',610,{fixed:true}),activity('C',720)]);const calls=[];const r=await run(f,async x=>{calls.push(x);return basic});assert.equal(calls.length,1);assert.equal(r.status,'active_day_replan_blocked');assert.equal(r.routePreview.days[0].activities[1].proposedStart,null);assert.ok(r.issues.some(i=>i.code==='FIXED_ARRIVAL_CONFLICT'))});
test('all completed visits allow return-only preview, no fabricated extra visit',async()=>{const f=fixture([activity('A',540)]);const r=await run(f);assert.equal(r.status,'active_day_replan_preview');assert.equal(r.routePreview.days[0].activities.length,0);assert.equal(r.routeRequestsAttempted,1)});
test('parked car elsewhere or conflicting place identity blocks before routing',async()=>{const f=fixture();f.state.carState='elsewhere';await assert.rejects(run(f),{code:'PARKED_CAR_RECOVERY_REVIEW'});f.state.carState='none';f.state.currentPlace={label:'B',placeId:'Wrong',confirmed:true};await assert.rejects(run(f),{code:'CURRENT_PLACE_ID_CONFLICT'})});
test('available car cannot be abandoned by a walk-only return',async()=>{const f=fixture([activity('A',540)]);f.state.carState='at_current';const r=await run(f);assert.ok(r.issues.some(i=>i.code==='CAR_NOT_RETURNED'));assert.equal(r.status,'active_day_replan_blocked')});
test('missing place identity prevents route calls, not fabricated duration',async()=>{const f=fixture();const m=geoManifest(f.saved);f.selection.places[m.places.find(p=>p.label==='B').slot].confirmed=false;const r=await run(f,async()=>{throw Error('unexpected')});assert.equal(r.routeRequestsAttempted,0);assert.equal(r.status,'active_day_replan_blocked')});
test('minimum activity gap preserved in remaining schedule',async()=>{const f=fixture([activity('A',540),activity('B',600),activity('C',660)]);f.saved.result.preview.activityPreferences={minGapMinutes:45};const r=await run(f);assert.equal(r.routePreview.days[0].activities[0].proposedStart,615);assert.equal(r.routePreview.days[0].activities[1].proposedStart,690)});
