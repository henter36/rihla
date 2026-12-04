import test from 'node:test';
import assert from 'node:assert/strict';
import {geoManifest} from '../server/research-geo.mjs';
import {localInstant,transitTimeline,transportPlan,previewTransport} from '../server/research-transport.mjs';
const date='2027-01-02',zone='Europe/Madrid',now=Date.parse('2026-12-04T00:00:00Z');
const visit=(id,start=600,fixed=false)=>({id,title:id,place:id,start,duration:30,earliest:540,latest:1200,fixed});
function fixture(activities=[visit('A')]){
 const saved={input:{destination:'City'},result:{preview:{trip:{days:[{id:'d1',date,zone,mode:'walk',start:540,end:1200,startPlace:'Station',endPlace:'Station',activities}]}}}};
 const m=geoManifest(saved),selection={fingerprint:m.fingerprint,places:Object.fromEntries(m.places.map(p=>[p.slot,{placeId:p.label,confirmed:true}]))};
 const policy=transportPlan(m,saved).policyTemplate;return {saved,m,selection,policy};
}
const basic={status:'provider_response',source:'Google Maps',durationMinutes:20,distanceMeters:1000};
const step=(depart,arrive,line='L1')=>({travelMode:'TRANSIT',transitDetails:{stopDetails:{departureTime:depart,arrivalTime:arrive,departureStop:{name:'From'},arrivalStop:{name:'To'}},transitLine:{nameShort:line,vehicle:{type:'BUS'}},stopCount:3}});
const walk=s=>({travelMode:'WALK',staticDuration:s+'s'});
const schedule={...basic,durationMinutes:35,legs:[{steps:[walk(300),step('2027-01-02T08:10:00Z','2027-01-02T08:20:00Z'),walk(180),step('2027-01-02T08:25:00Z','2027-01-02T08:32:00Z','L2'),walk(180)]}],transitFare:{currencyCode:'EUR',units:'2',nanos:500000000}};
const run=(f,route)=>previewTransport(f.m,f.saved,f.selection,f.policy,{route,now,env:{},fetcher:async()=>{throw Error('network forbidden')}});
test('local date conversion accounts for winter/summer and rejects DST gaps/folds',()=>{assert.equal(localInstant(date,540,zone),'2027-01-02T08:00:00.000Z');assert.equal(localInstant('2027-07-02',540,zone),'2027-07-02T07:00:00.000Z');assert.throws(()=>localInstant('2027-03-28',150,zone),{code:'NONEXISTENT_LOCAL_TIME'});assert.throws(()=>localInstant('2027-10-31',150,zone),{code:'AMBIGUOUS_LOCAL_TIME'})});
test('transit timeline exposes actual stop times, transfers, walking and published fare',()=>{const t=transitTimeline(schedule,'2027-01-02T08:00:00Z',{date,zone});assert.equal(t.arrival,575);assert.equal(t.transfers,1);assert.equal(t.walkingMinutes,11);assert.equal(t.boardings[0].waitingMinutes,5);assert.equal(t.boardings[1].line,'L2');assert.deepEqual(t.reportedFare,{currency:'EUR',amount:2.5})});
test('impossible transfer or missing transit details blocks the route',()=>{assert.throws(()=>transitTimeline({...schedule,legs:[]},'2027-01-02T08:00:00Z',{date,zone}),{code:'TRANSIT_DETAILS_MISSING'});assert.throws(()=>transitTimeline({...schedule,legs:[{steps:[walk(900),step('2027-01-02T08:10:00Z','2027-01-02T08:20:00Z')]}]},'2027-01-02T08:00:00Z',{date,zone}),{code:'TRANSIT_TIMELINE_CONFLICT'})});
test('explicit mixed transit outbound and walk return respects date and fixed windows',async()=>{const f=fixture([visit('A',570,true)]);f.policy.days[0].legs[0].modes=['transit'];const calls=[];const r=await run(f,async x=>{calls.push(x);return x.mode==='transit'?schedule:basic});assert.equal(calls[0].departureTime,'2027-01-02T08:00:00.000Z');assert.equal(r.days[0].legs[0].arrival,580);assert.equal(r.days[0].activities[0].proposedStart,570);assert.ok(r.days[0].issues.some(i=>i.code==='FIXED_ARRIVAL_CONFLICT'));assert.equal(r.canApprove,false);assert.equal(calls[1].mode,'walk')});
test('earliest allowed arrival wins; walking is not an implicit fallback',async()=>{const f=fixture();f.policy.days[0].legs[0].modes=['transit','walk'];const r=await run(f,async x=>x.mode==='transit'?schedule:basic);assert.equal(r.days[0].legs[0].mode,'walk');assert.equal(r.days[0].legs[0].options.length,2);f.policy.days[0].legs[0].modes=['transit'];const q=await run(f,async()=>({...schedule,legs:[]}));assert.equal(q.days[0].status,'blocked');assert.equal(q.routeRequestsAttempted,1)});
test('car cannot be used after leaving it at a different place',async()=>{const f=fixture([visit('A'),visit('B',700)]);const p=f.policy.days[0];p.carAtStart=true;p.legs[0].modes=['walk'];p.legs[1].modes=['car'];const r=await run(f,async()=>basic);assert.equal(r.routeRequestsAttempted,1);assert.equal(r.days[0].status,'blocked');assert.ok(r.days[0].issues.some(i=>i.options?.some(o=>o.reason==='CAR_NOT_AT_ORIGIN')))});
test('used car must return with traveler, not be abandoned',async()=>{const f=fixture();const p=f.policy.days[0];p.carAtStart=true;p.legs[0].modes=['car'];p.legs[1].modes=['walk'];const r=await run(f,async()=>basic);assert.ok(r.days[0].issues.some(i=>i.code==='CAR_NOT_RETURNED'));assert.equal(r.days[0].status,'blocked')});
test('out of horizon transit does not make a provider request',async()=>{const f=fixture();f.policy.days[0].legs[0].modes=['transit'];const r=await previewTransport(f.m,f.saved,f.selection,f.policy,{now:Date.parse('2026-01-01Z'),env:{},fetcher:async()=>{},route:async()=>{throw Error('unexpected')}});assert.equal(r.routeRequestsAttempted,0);assert.equal(r.days[0].issues[0].options[0].reason,'TRANSIT_DATE_OUT_OF_RANGE')});
test('invalid policy or missing place does not spend provider requests',async()=>{const f=fixture();let calls=0;const route=async()=>{calls++;return basic};f.policy.days[0].legs[0].modes=['car'];await assert.rejects(run(f,route),{code:'INVALID_TRANSPORT_POLICY'});f.policy.days[0].legs[0].modes=['walk'];f.selection=f.m.selectionTemplate;const r=await run(f,route);assert.equal(calls,0);assert.equal(r.days[0].status,'blocked')});
test('mixed mode calls remain bounded and original trip unchanged',async()=>{const f=fixture(Array.from({length:25},(_,i)=>visit('A'+i,540+i*20)));const before=JSON.stringify(f.saved);let n=0;const r=await run(f,async()=>{n++;return {...basic,durationMinutes:1}});assert.ok(n<=24);assert.equal(n,r.routeRequestsAttempted);assert.equal(JSON.stringify(f.saved),before)});

test('explicit traveler preferences are enforced before selecting a route',async()=>{
 const f=fixture();f.policy.days[0].legs[0].modes=['walk','transit'];f.policy.preferences={maxTransfersPerLeg:0};
 const r=await run(f,async x=>x.mode==='transit'?schedule:basic);
 assert.equal(r.days[0].legs[0].mode,'walk');assert.equal(r.days[0].legs[0].options.find(o=>o.mode==='transit').reason,'TRANSFERS_LIMIT');
});
test('invalid preferences fail before provider calls',async()=>{
 const f=fixture();f.policy.preferences={maxWalkMetersPerLeg:-5};let calls=0;
 await assert.rejects(run(f,async()=>{calls++;return basic}),{code:'INVALID_TRAVEL_PREFERENCES'});assert.equal(calls,0);
});
