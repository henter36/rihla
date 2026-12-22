import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createApiSource} from '../mobile/ui/api-source.cjs';
import {editApi,reviewedChange,readChange,visitPreviewError} from '../mobile/ui/visit-readback.cjs';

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

test('preview explains HTTP refusals separately from connection loss, without approving',async()=>{
  const cases=[
    [400,'REFERENCE_WHOLE_INPUT_INVALID',/بيانات الطلب الأصلي/],
    [400,'REFERENCE_EDIT_INVALID',/قبول طلب المعاينة/],
    [401,'UNAUTHORIZED',/جلسة الاتصال/],
    [403,'FORBIDDEN',/فتح هذه الرحلة/],
    [404,'NOT_FOUND',/فتح هذه الرحلة/],
    [409,'REFERENCE_EDIT_STALE',/التحقق من نسخته/],
    [422,'REFERENCE_EDIT_TRANSPORT_REVIEW',/الانتقال.*بقي الموعد كما هو/],
    [422,'REFERENCE_EDIT_WINDOW_CONFLICT',/اختر وقتًا آخر/],
    [503,'UNAVAILABLE',/الخادم إكمال المعاينة/],
    [0,null,/تحقق من الاتصال/],
  ];
  const health={fixture:true,generationStrategy:'reference_model',referenceWholeJourneyVersion:2,
    providerResponses:'synthetic',referenceVisitEditVersion:1};
  for(const [status,code,expected] of cases){
    const calls=[];
    const source=createApiSource({base:'http://localhost:8788',token:'fixture',health,fetcher:async(url,init)=>{
      calls.push([init.method,new URL(url).pathname]);
      if(status===0)throw new Error('connection lost');
      return new Response(JSON.stringify({error:code}),{status,headers:{'Content-Type':'application/json'}});
    }});
    await assert.rejects(source.visitEdit.preview(saved,visit.id,720),error=>{
      const message=visitPreviewError(error);
      assert.equal(error.status,status);
      assert.match(message,expected);
      if(status!==0)assert.doesNotMatch(message,/تحقق من الاتصال/);
      if(typeof code==='string')assert.ok(!message.includes(code));
      return true;
    });
    assert.deepEqual(calls,[['POST','/trips/'+saved.id+'/reference-visit-edit/preview']]);
  }
  assert.match(visitPreviewError(new Error('unverified preview')),/لم يُحفظ أي تغيير/);
});
