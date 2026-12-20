import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import refresh from '../mobile/ui/program-refresh.cjs';

const {draft,saved}=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const {requestId}=draft;

test('a missing approval receipt and a failed lookup allow reads only until the same save is verified',async()=>{
  const reads=[];
  const api={
    async jobStatus(id){
      reads.push(id);
      if(reads.length===1)throw new Error('lost read');
      return {requestId,status:'saved',savedTripId:saved.id};
    },
    async savedModel(id){reads.push(id);return saved},
  };
  const failure={unverifiedReceipt:true};
  assert.equal(refresh.uncertainWholeSave(failure),true);
  await assert.rejects(refresh.recoverWholeSave(api,requestId,draft,failure),/lost read/);
  assert.deepEqual(await refresh.recoverWholeSave(api,requestId,draft,failure),{id:saved.id,revision:saved.revision});
  assert.deepEqual(reads,[requestId,requestId,saved.id]);
});

test('only uncertainty requires read-only recovery, not an explicit rejection',()=>{
  for(const error of [{offline:true},{status:408},{status:500},{status:503}]){
    assert.equal(refresh.uncertainWholeSave(error),true);
  }
  for(const error of [null,{status:403},{status:409},{status:410},new Error('other')]){
    assert.equal(refresh.uncertainWholeSave(error),false);
  }
});

test('the same receipt cannot conceal changed flight, lodging or day content',async()=>{
  const status={requestId,status:'saved',savedTripId:saved.id};
  const verify=model=>refresh.recoverWholeSave({
    jobStatus:async()=>status,savedModel:async()=>model,
  },requestId,draft,{unverifiedReceipt:true});
  for(const modify of [
    j=>{j.travelSegments[1].alternatives=[]},
    j=>{j.travelSegments[1].alternatives.reverse()},
    j=>{j.lodging[0].chosenOptionId=j.lodging[0].options[1].id},
    j=>{j.referencePlan.days[0].visits=[]},
  ]){
    const changed=structuredClone(saved);
    modify(changed.journey);
    assert.equal(refresh.matchesTrip(changed,saved.id,null,saved.revision),true);
    assert.equal(refresh.matchesTrip(changed,saved.id,null,saved.revision,draft.journey),false);
    assert.equal(await verify(changed),null);
  }
  const later={...saved,revision:saved.revision+1};
  assert.equal(refresh.matchesTrip(later,saved.id,null,saved.revision),true);
  assert.equal(refresh.matchesTrip(later,saved.id,null,saved.revision,draft.journey),false);
  const reorder=value=>{
    if(Array.isArray(value))return value.map(item=>reorder(item));
    if(value!==null&&typeof value==='object')return Object.fromEntries(Object.keys(value).reverse().map(k=>[k,reorder(value[k])]));
    return value;
  };
  const reordered=reorder(saved);
  assert.equal(refresh.matchesTrip(reordered,saved.id,null,saved.revision,draft.journey),true);
  assert.deepEqual(await verify(reordered),{id:saved.id,revision:saved.revision});
});

test('a whole-only host cannot reopen a bare day plan on a new session',()=>{
  const {id,revision,kind,journey}=saved;
  const bare={id,revision,kind,referencePlan:journey.referencePlan};
  // The whole-only host advertises V2 at connection; no prior receipt or cache
  // is needed to tell the two routes apart.
  assert.equal(refresh.matchesTrip(bare,id,null,undefined,undefined,true),false);
  assert.equal(refresh.matchesTrip(saved,id,null,undefined,undefined,true),true);
  // The same response is still legitimate on the older day-plan-only host.
  assert.equal(refresh.matchesTrip(bare,id),true);
});

test('only a new revision may change a previously verified whole journey',()=>{
  for(const edit of [
    j=>{j.travelSegments[1].alternatives=[]},
    j=>{j.lodging[0].chosenOptionId=j.lodging[0].options[1].id},
    j=>{j.referencePlan.days[0].visits=[]}
  ]){
    const changed=structuredClone(saved);
    edit(changed.journey);
    assert.equal(refresh.matchesTrip(changed,saved.id,saved),false);
    assert.equal(refresh.matchesTrip({...changed,revision:saved.revision+1},saved.id,saved),true);
  }
  const copy=JSON.parse(JSON.stringify(saved));
  assert.equal(refresh.matchesTrip(copy,saved.id,saved),true);
  const reorder=Object.fromEntries(Object.entries(saved.journey).reverse());
  assert.equal(refresh.matchesTrip({...saved,journey:reorder},saved.id,saved),true);
});

test('refresh cannot replace the shown journey with different content at the same revision even without a cache',()=>{
  const changed=structuredClone(saved);
  changed.journey.travelSegments[1].alternatives=[];
  let current={tripId:saved.id,model:saved},persisted=0,refreshed=0;
  const update=model=>refresh.applyRefresh({model,tripId:saved.id,current,cached:null,
    persist:()=>{persisted++},setProgram:fn=>{current=fn(current)},refreshGaps:()=>{refreshed++}});
  assert.equal(update(changed),false);
  assert.equal(current.model,saved);
  assert.equal(persisted,0);
  assert.equal(refreshed,0);
  const later={...changed,revision:saved.revision+1};
  assert.equal(update(later),true);
  assert.equal(current.model,later);
  assert.equal(persisted,1);
  assert.equal(refreshed,1);
});
