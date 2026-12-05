import test from 'node:test';
import assert from 'node:assert/strict';
import {matrixKey,matrixInsertionPlans} from '../server/placement-matrix.mjs';
import {placementCandidates,createPlacementOptions,placementImpact} from '../server/placement-options.mjs';
const now=Date.parse('2027-01-01T00:00:00Z');
const day={id:'a',date:'2027-01-02',zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',mode:'walk',start:540,end:840,activities:[{id:'flex',title:'Gallery',place:'Gallery',start:600,duration:40,earliest:555,latest:750},{id:'fixed',title:'Booking',place:'Station',start:750,duration:45,fixed:true,bookingKey:'synthetic'}]};
const trip={id:'matrix-trip',revision:1,days:[day],routes:[]};
const candidate={title:'Museum',place:'Museum',duration:40,openingWindows:[{date:day.date,start:600,end:650}]};
const input={baseRevision:1,candidate};
function fixture(t=trip,c=candidate){
 const d=t.days[0],stops=[{id:'$start',place:d.startPlace},...d.activities.map(a=>({id:a.id,place:a.place})),{id:'$candidate',place:c.place},{id:'$end',place:d.endPlace}].map((s,i)=>({...s,identityRef:'fixture-'+i}));
 return {key:matrixKey(t,c),observedAt:new Date(now).toISOString(),expiresAt:new Date(now+600000).toISOString(),days:[{dayId:d.id,date:d.date,zone:d.zone,mode:'walk',stops,legs:stops.flatMap(a=>stops.filter(b=>b.id!==a.id).map(b=>({from:a.id,to:b.id,minutes:5,walkMeters:100})))}]};
}
test('one trusted matrix moves only flexible bounded visits and preserves exact booking',()=>{
 const matrix=fixture(),original=structuredClone(trip),r=placementCandidates(trip,input,{now,readMatrix:()=>matrix});
 assert.ok(r.entries.length>0);assert.deepEqual(trip,original);
 const e=r.entries[0],after=e.proposal.next.days[0];
 assert.equal(after.activities.find(a=>a.id==='fixed').start,750);
 assert.deepEqual(after.activities.find(a=>a.id==='fixed'),day.activities[1]);
 assert.ok(e.option.impact.moved.some(m=>m.activityId==='flex'));
 assert.equal(e.option.impact.walkDeltaKm,0.1);
 assert.deepEqual(e.option.impact.removed,[]);
 assert.equal(e.proposal.requiresRouteReview,true);
 assert.deepEqual(e.proposal.next.routes,[]);
 assert.deepEqual(placementImpact(trip,e.proposal.next,day.id,{walkDeltaKm:.1}),e.option.impact);
});
test('unbounded visits are not moved, walking budget and directed matrix respected',()=>{
 const t=structuredClone(trip);delete t.days[0].activities[0].earliest;delete t.days[0].activities[0].latest;
 const fixed=matrixInsertionPlans(t,candidate,fixture(t),{now});
 assert.equal(fixed.plans.length,0);
 assert.equal(matrixInsertionPlans(trip,candidate,fixture(),{now,walkBudgetKm:.2}).plans.length,0);
 const m=fixture();
 m.days[0].legs.find(l=>l.from==='$candidate'&&l.to==='flex').minutes=180;
 m.days[0].legs.find(l=>l.from==='flex'&&l.to==='$candidate').minutes=180;
 assert.equal(matrixInsertionPlans(trip,candidate,m,{now}).plans.length,0);
});
test('missing, expired, duplicate, or mismatched matrix never fabricates a measured option',()=>{
 const stale=fixture();stale.expiresAt=new Date(now).toISOString();
 const missing=fixture();missing.days[0].legs.pop();
 const wrong=fixture();wrong.key='other';
 const duplicate=fixture();duplicate.days[0].legs[1]=duplicate.days[0].legs[0];
 for(const m of [stale,missing,wrong,duplicate]){
  const r=placementCandidates(trip,input,{now,readMatrix:()=>m});
  assert.equal(r.response.options.length,0);assert.equal(r.response.fallback.saved,false);
 }
});
test('cached measured impact exactly matches proposal; matrix expiry limits preview even without trip mutation',()=>{
 let clock=now;
 const m=fixture();m.expiresAt=new Date(now+60000).toISOString();
 const proposals=new Map(),store={get:()=>trip,getProposal:id=>proposals.get(id),putProposal:(id,t,p)=>proposals.set(id,p)};
 const service=createPlacementOptions({clock:()=>clock,readMatrix:()=>m});
 const r=service.list(trip,input),o=r.options[0];
 const p=service.propose(trip,o.optionId,{baseRevision:1},store);
 assert.deepEqual(p.impact,o.impact);assert.equal(p.requiresRouteReview,true);
 assert.ok(!JSON.stringify(p).includes('identityRef'));
 clock+=60000;assert.throws(()=>service.propose(trip,o.optionId,{baseRevision:1},store),{status:409});
});

test('changed profile revision invalidates matrix and non-matrix preview before writing a proposal',()=>{
 let revision=1;
 const service=createPlacementOptions({clock:()=>now,readMatrix:()=>fixture()});
 const o=service.list(trip,input,{walkBudgetKm:1,preferenceRevision:revision}).options[0];
 revision++;
 const store={getPreferences:()=>({revision}),get(){throw Error('must not read after stale preference')},putProposal(){throw Error('must not write')}};
 assert.throws(()=>service.propose(trip,o.optionId,{baseRevision:1},store),{status:409});
});
