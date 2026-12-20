import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createApiSource} from '../mobile/ui/api-source.cjs';
import {editApi,reviewedChange,readChange} from '../mobile/ui/visit-readback.cjs';

const {saved}=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const day=saved.journey.referencePlan.days[1];
const visit=day.visits[0];
visit.durationMinutes=60;
const command={tripId:saved.id,baseRevision:saved.revision,activityId:visit.id,proposedStart:720};
const legs=day.legs.map(({id,mode,durationMinutes,departAt,arriveAt})=>{
  const times={departAt,arriveAt};
  return {id,mode,durationMinutes,before:times,after:times,changed:false};
});
const preview={...command,status:'visit_edit_preview',bookingExecuted:false,previewFingerprint:'a'.repeat(64),
  impact:{dayId:day.id,previousStart:600,proposedStart:720,proposedEnd:780,gapMinutes:60,legs}};
const updated=structuredClone(saved);
updated.revision++;
updated.journey.referencePlan.days[1].visits[0].start=720;

test('only the whole fixture explicitly advertising edit v1 can edit',()=>{
  const health={fixture:true,generationStrategy:'reference_model',referenceWholeJourneyVersion:2,providerResponses:'synthetic'};
  const source=patch=>createApiSource({base:'http://localhost:8788',token:'fixture',health:{...health,...patch}});
  assert.equal(source({}).visitEdit,null);
  assert.equal(source({referenceVisitEditVersion:1,fixture:false}).visitEdit,null);
  assert.equal(typeof source({referenceVisitEditVersion:1}).visitEdit.preview,'function');
});

test('match the reviewed visit and entire saved journey, including alternatives',async()=>{
  const change=reviewedChange(saved,command,preview);
  for(const patch of [{baseRevision:1},{tripId:'other'},{activityId:'other'},{proposedStart:0},{previewFingerprint:''},{bookingExecuted:true}]){
    assert.equal(reviewedChange(saved,command,{...preview,...patch}),null);
  }
  assert.equal(await readChange(()=>saved,change),null);
  for(const alter of [m=>m.revision++,m=>m.journey.lodging.pop(),m=>m.journey.travelSegments[0].alternatives.push({mode:'walk'}),m=>m.journey.referencePlan.days.reverse()]){
    const wrong=structuredClone(updated);
    alter(wrong);
    assert.equal(await readChange(()=>wrong,change),null);
  }
  assert.equal(await readChange(()=>updated,change),updated);
  assert.equal(visit.start,600);
});

test('lost edit response and delayed read back never repeat approval or generation',async()=>{
  const calls=[];
  const api=editApi(async(method,path,body)=>{
    calls.push([method,path,body]);
    if(path.endsWith('/preview'))return preview;
    if(path.endsWith('/approve'))throw new Error('lost');
    return calls.length===3?saved:updated;
  });
  const change=await api.preview(saved,visit.id,720);
  assert.equal(await api.save(change),null);
  assert.equal(await api.save(change),updated);
  const root='/trips/'+saved.id;
  assert.deepEqual(calls.map(([method,path])=>[method,path]),[
    ['POST',root+'/reference-visit-edit/preview'],['POST',root+'/reference-visit-edit/approve'],
    ['GET',root+'/model'],['GET',root+'/model']]);
  assert.deepEqual(calls[1][2],{...calls[0][2],previewFingerprint:preview.previewFingerprint});
});
