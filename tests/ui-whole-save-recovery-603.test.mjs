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
