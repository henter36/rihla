// Proposed wire examples only. This is not a runtime acceptance or provider test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const {plan,save}=JSON.parse(read('contracts/examples/proposed/reference-plan.json'));
const schemas=Object.fromEntries(read('contracts/openapi.yaml').split('\n').filter(l=>/^    Reference\w+Proposed: /.test(l)).map(l=>{const at=l.indexOf(': ');return [l.slice(4,at),JSON.parse(l.slice(at+2))]}));
test('reference planning fixtures use proposed schemas, without a new HTTP route or route review receipt',()=>{
 assert.ok(Object.keys(schemas).length>0);
 for(const s of Object.values(schemas))assert.equal(s['x-status'],'proposed');
 assert.deepEqual(Object.keys(save).sort(),[...schemas.ReferencePlanSaveProposed.required].sort());
 assert.equal(save.saveMode,'planning');
 assert.equal(save.acceptTentativeActivities,true);
 assert.ok(!Object.hasOwn(save,'reviewId'));
 assert.equal(plan.strategy,'reference_model');
 assert.deepEqual(Object.keys(plan).sort(),[...schemas.ReferencePlanProposed.required].sort());
});
test('reference plan example preserves the model order and distinguishes a preliminary event and a protected appointment',()=>{
 const [first,second]=plan.days;
 assert.notEqual(first.city,second.city);
 assert.deepEqual(first.endPlace,second.startPlace);
 assert.deepEqual(first.visits.map(v=>v.id),['v1','v2']);
 assert.equal(first.visits[1].protectedActivityId,'user-fixed-1');
 assert.equal(first.visits[1].start,720);
 assert.equal(first.visits[1].durationMinutes,30);
 assert.equal(first.preliminaryOptions[0].dateEvidence.verification,'unchecked');
 assert.ok(plan.days.every(d=>d.visits.every(v=>v.id!=='o1')));
 for(const day of plan.days){
  const ids=new Set([day.id+':start',day.id+':end',...day.visits.map(v=>v.id)]);
  for(const leg of day.legs){
   assert.ok(ids.has(leg.fromId)&&ids.has(leg.toId));
   assert.equal((Date.parse(leg.arriveAt)-Date.parse(leg.departAt))/60000,leg.durationMinutes);
   assert.equal(leg.duration.basis,'model_estimate');
   assert.equal(leg.duration.verification,'unchecked');
  }
 }
 assert.ok(first.legs.some(l=>l.mode==='car'));
});
test('published fixture information and model estimate stay separate; unknown prices are not invented',()=>{
 const visit=plan.days[0].visits[0];
 assert.equal(visit.hours.basis,'source_reported');
 assert.equal(visit.hours.verification,'supported');
 assert.ok(plan.sources.some(s=>visit.hours.sourceIds.includes(s.id)&&s.retrievedAt));
 assert.equal(visit.duration.basis,'model_estimate');
 assert.equal(visit.duration.verification,'unchecked');
 assert.equal(visit.price,null);
 assert.equal(visit.availability,'unknown');
 assert.equal(plan.readiness,'conditional');
});
