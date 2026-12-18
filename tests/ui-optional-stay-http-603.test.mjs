// Loopback only, using the same synthetic model-first service as device-fixture.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {createFixtureServer} from '../server/device-fixture.mjs';
import nt from '../mobile/ui/new-trip-model.cjs';
import base from '../mobile/ui/day-base.cjs';

async function readDraft(root,headers,id){
  for(let n=0;n<100;n++){
    const status=await (await fetch(root+'/jobs/'+id,{headers})).json();
    if(status.status==='draft_ready'){
      const reply=await fetch(root+'/'+id,{headers});
      assert.equal(reply.status,200);
      return reply.json();
    }
    assert.ok(['queued','running'].includes(status.status),JSON.stringify(status));
    await wait(25);
  }
  assert.fail('The synthetic generation job did not return a draft');
}

test('dated web request without a stay produces a three-day schedule through the existing HTTP job',async()=>{
  const fixture=createFixtureServer({generationStrategy:'model_first'});
  fixture.server.listen(0,'127.0.0.1');
  await once(fixture.server,'listening');
  try{
    const root='http://127.0.0.1:'+fixture.server.address().port+'/itineraries';
    const headers={Authorization:'Bearer '+fixture.token,'Content-Type':'application/json'};
    const now=Date.now();
    const form={...nt.initialForm(now),destination:'Madrid',startDate:new Date(now+2*86400000).toISOString().slice(0,10)};
    const dayPoint=base.pointChoices(form)[0];
    const body=nt.buildRequest({...form,dayPoint},'11111111-1111-4111-8111-111111111111',now);
    assert.equal(form.basePlace,'');
    const response=await fetch(root+'/jobs',{method:'POST',headers,body:JSON.stringify(body)});
    assert.equal(response.status,202,await response.text());
    const draft=await readDraft(root,headers,body.requestId);
    assert.equal(draft.trip.days.length,3);
    assert.ok(draft.trip.days.every(d=>d.startPlace===dayPoint && d.endPlace===dayPoint));
    assert.ok(draft.trip.days.some(d=>d.activities.length>0));
  }finally{
    await new Promise(resolve=>fixture.server.close(resolve));
    await fixture.cleanup();
  }
});
