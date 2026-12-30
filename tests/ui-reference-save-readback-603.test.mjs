import test from 'node:test';
import assert from 'node:assert/strict';
import refresh from '../mobile/ui/program-refresh.cjs';

const requestId='job';
const draft={requestId,trip:{id:'trip',revision:1},bookingExecuted:false,
  referencePlan:{days:[{visits:[{start:570}],legs:[{durationMinutes:30}]}]}};
const status={requestId,status:'saved',savedTripId:'trip'};
const model={kind:'private_reference_trip',id:'trip',revision:2,referencePlan:structuredClone(draft.referencePlan)};
const lost={offline:true};

test('day plan: lost approval then lost read can be confirmed with only status and model reads',async()=>{
  const reads=[];
  const api={
    async jobStatus(id){reads.push(id);return status},
    async savedModel(id){
      reads.push(id);
      if(reads.length===2){throw new Error('offline')}
      return model;
    },
  };
  await assert.rejects(refresh.recoverDaySave(api,requestId,draft,lost),/offline/);
  assert.deepEqual(await refresh.recoverDaySave(api,requestId,draft,{unverifiedReceipt:true}),{id:'trip'});
  assert.deepEqual(reads,['job','trip','job','trip']);
});

test('day plan: rejection, mismatched job or another trip cannot open a saved model',async()=>{
  for(const reply of [{requestId:'other'},{savedTripId:'other'},{status:'pending'}]){
    const api={jobStatus:async()=>({...status,...reply})};
    assert.equal(await refresh.recoverDaySave(api,requestId,draft,lost),null);
  }
  assert.equal(await refresh.recoverDaySave({},requestId,draft,{status:409}),null);
  assert.equal(await refresh.recoverDaySave({},requestId,{...draft,journey:{}},lost),null);
});

test('day plan: reject changed schedule, revision, kind and whole-journey substitution',async()=>{
  for(const change of [{id:'other'},{kind:'other'},{revision:3},{journey:{}},
    {referencePlan:{days:[{visits:[{start:571}],legs:[{durationMinutes:30}]}]}},
    {referencePlan:{days:[{visits:[{start:570}],legs:[]}]}}]){
    const api={jobStatus:async()=>status,savedModel:async()=>({...model,...change})};
    assert.equal(await refresh.recoverDaySave(api,requestId,draft,lost),null);
  }
});
