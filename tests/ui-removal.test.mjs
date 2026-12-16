import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import rm from '../mobile/ui/removal.cjs';
import api from '../mobile/ui/api-source.cjs';
const read=name=>JSON.parse(readFileSync(new URL('../contracts/examples/proposed/'+name+'.json',import.meta.url)));
const {preview,previewInput,approve,saved,reject,declined,unknown}=read('reference-removal-v3');
const plan=read('reference-partial-schedule-v3').draft.referencePlan;
const model={id:preview.tripId,revision:preview.baseRevision,referencePlan:plan};
test('only the synthetic v3 reference host and flexible visits enable removal',()=>{
 const source=health=>api.createApiSource({base:'http://localhost',token:'fake',health});
 const health={fixture:true,generationStrategy:'reference_model',referencePlanVersion:3};
 assert.equal(source(health).partialRemoval,true);
 assert.equal(source({...health,fixture:false}).partialRemoval,false);
 assert.equal(source({...health,referencePlanVersion:2}).partialRemoval,false);
 assert.equal(rm.canEdit(model,preview.before.visits[0]),true);
 assert.equal(rm.canEdit(model,plan.days[0].visits[2]),false);
});
test('preview is bound to both the saved day and the allowed delta',()=>{
 assert.ok(rm.previewValid(preview,previewInput,plan));
 for(const mutate of [p=>p.baseRevision++,p=>p.after.visits[0].start++,p=>p.after.legs[0].durationMinutes=0,
  p=>p.before.visits.pop(),p=>p.unverifiedAfter++,p=>p.previewId='invalid']){
  const altered=structuredClone(preview);
  mutate(altered);
  assert.equal(rm.previewValid(altered,previewInput,plan),false);
 }
});
test('only the matching final receipt resolves a pending decision',()=>{
 assert.ok(rm.confirmed(saved,approve));
 assert.ok(rm.confirmed(declined,reject));
 for(const change of [{revision:2},{bookingExecuted:true},{outcome:'declined'},...Object.keys(approve).map(k=>({[k]:'other'}))]){
  assert.equal(rm.confirmed({...saved,...change},approve),false);
 }
 assert.equal(rm.confirmed(unknown,approve),false);
});
