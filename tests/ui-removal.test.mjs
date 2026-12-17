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

function tab(t,initial){
 const previous=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
 const entries=new Map();
 const store={getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
 Object.defineProperty(globalThis,'sessionStorage',{value:store,configurable:true});
 t.after(()=>{
  if(previous)Object.defineProperty(globalThis,'sessionStorage',previous);
  else Reflect.deleteProperty(globalThis,'sessionStorage');
 });
 const set=value=>store.setItem('rihla.partial.removal.'+approve.tripId,value);
 set(initial);
 return {store,set};
}

test('broken tab data remains until explicit cleanup and never overwrites another pending decision',t=>{
 const {set}=tab(t,'{bad');
 const id=approve.tripId;
 const damaged=rm.pending(id);
 assert.equal(damaged.corrupt,true);
 assert.equal(rm.remember(approve),false);
 set(JSON.stringify(reject));
 assert.equal(rm.discardBroken(id,damaged),false);
 assert.deepEqual(rm.pending(id),reject);
 rm.forget(approve);
 assert.deepEqual(rm.pending(id),reject);
 rm.forget(reject);
 assert.equal(rm.pending(id),null);
 assert.equal(rm.remember(approve),true);
 assert.deepEqual(rm.pending(id),approve);
});

test('invalid decision fields and malformed JSON can be cleared without closing the tab',t=>{
 const {set}=tab(t,'');
 const id=approve.tripId;
 for(const raw of ['null','{bad','false',JSON.stringify({...approve,dayId:''}),JSON.stringify({...approve,visitId:null})]){
  set(raw);
  const item=rm.pending(id);
  assert.equal(item.corrupt,true);
  assert.equal(rm.discardBroken(id,item),true);
  assert.equal(rm.pending(id),null);
 }
 assert.equal(rm.remember(approve),true);
});

test('denied tab storage cannot permit a write or discard the pending receipt',t=>{
 const {store}=tab(t,'{bad');
 const item=rm.pending(approve.tripId);
 store.getItem=()=>{throw new Error('unavailable')};
 assert.equal(rm.pending(approve.tripId),undefined);
 assert.equal(rm.discardBroken(approve.tripId,item),false);
 assert.equal(rm.remember(approve),false);
});
