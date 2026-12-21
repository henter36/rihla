import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createApiSource} from '../mobile/ui/api-source.cjs';
import {datedApi,view,ROOT,REQUEST} from '../mobile/ui/dated-fixture-client.cjs';
import {datedJourneyRows,wholePlan} from '../mobile/ui/whole-journey.cjs';

const {draft,save}=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url),'utf8'));
const {saved,list}=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-dated-transport.json',import.meta.url),'utf8'));
const health={fixture:true,mode:'synthetic-device-fixture',providerResponses:'synthetic',generationStrategy:'dated_fixture'};
const base='http://127.0.0.1:8788';
const token=n=>'rihla-fixture-'+n.repeat(48);
const request=ROOT+'/requests/'+REQUEST;
function reply(value,status=200){return {ok:status<400,status,json:async()=>structuredClone(value)}}
function fixture(){
 const calls=[];
 let current=null,loseStage=false,loseSave=false,alter=false;
 const connect=key=>datedApi(createApiSource({base,token:token(key),health,fetcher:async(url,init)=>{
  const path=url.slice(base.length),body=init.body&&JSON.parse(init.body);
  calls.push({path,method:init.method,body});
  if(init.method==='GET'){
   if(path===request)return current?reply(current):reply({error:'NOT_FOUND'},404);
   if(path===ROOT+'/trips')return reply(current?.status==='saved'?list:{trips:[]});
   if(path===ROOT+'/trips/'+draft.tripId){
    const result=structuredClone(current);
    if(alter)result.journey.lodging[0].options.pop();
    return reply(result);
   }
  }
  if(path===ROOT+'/requests'){
   assert.deepEqual(body,{requestId:REQUEST});current=structuredClone(draft);
   if(loseStage)throw Error('lost response');
   return reply(current);
  }
  if(path===ROOT+'/save'){
   assert.deepEqual(body,save);current=structuredClone(saved);
   if(loseSave)throw Error('lost response');
   return reply(current);
  }
  throw Error('unexpected request');
 }}));
 return {connect,calls,loseStage(){loseStage=true},loseSave(){loseSave=true},alter(){alter=true}};
}

test('dated API capability requires exact synthetic local mode and never uses pending-tab',()=>{
 const make=(h=health,b=base,k=token('a'))=>createApiSource({base:b,token:k,health:h});
 assert.equal(make().datedFixture,true);
 assert.equal(make().pendingTab,null);
 assert.equal(make().acceptWholeJob,undefined);
 assert.equal(make({...health,generationStrategy:'unified_fixture'}).datedFixture,false);
 for(const h of [{...health,fixture:false},{...health,providerResponses:'live'},{...health,mode:'other'}]){
  assert.throws(()=>make(h));
 }
 assert.throws(()=>make(health,'https://example.com'));
 assert.throws(()=>make(health,base,'rihla-fixture-short'));
 assert.throws(()=>datedApi({datedFixture:false}));
});

test('explicit stage and save, reload and new credential discover and reopen the same trip by GET',async()=>{
 const f=fixture(),a=f.connect('a');
 assert.deepEqual(await a.discover(),{current:null,trips:[]});
 assert.ok(f.calls.every(c=>c.method==='GET'));
 const preview=await a.stage();
 assert.deepEqual(preview.current,draft);
 const b=f.connect('b');
 assert.deepEqual(await b.discover(),preview);
 const result=await b.save(preview.current);
 assert.deepEqual(result,{current:saved,trips:list.trips});
 const c=f.connect('c');
 const recovered=await c.discover();
 assert.deepEqual(await c.open(recovered,draft.tripId),saved);
 assert.deepEqual(view(draft),view(saved));
 assert.deepEqual(f.calls.filter(c=>c.method==='POST').map(c=>c.path),[ROOT+'/requests',ROOT+'/save']);
});

test('lost stage and save replies are recovered by GET, and a deliberate repeat reads only',async()=>{
 const f=fixture(),api=f.connect('a');
 f.loseStage();
 await assert.rejects(api.stage(),e=>e.offline===true);
 const preview=(await api.discover()).current;
 assert.deepEqual(preview,draft);
 assert.deepEqual((await api.stage()).current,draft);
 f.loseSave();
 await assert.rejects(api.save(preview),e=>e.offline===true);
 assert.deepEqual((await api.discover()).current,saved);
 assert.deepEqual((await api.save(preview)).current,saved);
 assert.equal(f.calls.filter(c=>c.method==='POST').length,2);
});

test('same ID and revision cannot conceal changed alternatives or permit a foreign trip read',async()=>{
 const f=fixture(),api=f.connect('a');
 const {current}=await api.stage();
 const changed=structuredClone(current);changed.journey.intercity[0].alternatives=[];
 await assert.rejects(api.save(changed));
 assert.equal(f.calls.filter(c=>c.path===ROOT+'/save').length,0);
 const result=await api.save(current);
 await assert.rejects(api.open(result,'foreign'));
 f.alter();
 await assert.rejects(api.open(result,current.tripId));
});

test('dated days retain model picks and alternatives without a fictitious departure or hotel',()=>{
 assert.equal(wholePlan(draft),null);
 const rows=id=>JSON.stringify(datedJourneyRows(draft.journey,id));
 assert.match(rows('d1'),/الذهاب غير محسوم/);
 assert.match(rows('d1'),/مبيت مدريد أ.*ترشيح النموذج/);
 assert.match(rows('d3'),/بديل · طيران.*المدة غير محددة/);
 assert.match(rows('d4'),/العودة غير محسومة/);
 assert.doesNotMatch(rows('d4'),/خيارات المبيت/);
 assert.equal(view(draft).plan.days.length,4);
 assert.equal(draft.journey.estimatedTotalCost,null);
});
