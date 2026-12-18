import test from 'node:test';
import assert from 'node:assert/strict';
import {createWishSearch} from '../mobile/ui/preview-wish-search.cjs';
import {saveChoice} from '../mobile/ui/wish-search.cjs';

const trip = {tripId:'trip-ist',baseRevision:2};
function setup(){
  let list = {tripId:trip.tripId,revision:2,items:[
    {id:'w-1',title:'متحف الألعاب'},
    {id:'w-2',title:'جولة',duration:90,note:'إن سمح الطقس'},
  ]};
  const read = ()=>list;
  const wishSearch = createWishSearch(read,value=>{list=value});
  const source = {wishSearch, get:async path=>{
    assert.equal(path,'/trips/trip-ist/wishlist');
    return read();
  }};
  return {source,read,search:query=>wishSearch.search({...trip,query})};
}

test('no free text, duplicate or expired reference can write a wish',async()=>{
  const {source,search,read}=setup();
  const save=resultId=>saveChoice({...trip,source,resultId});
  assert.deepEqual(await search('   '),[]);
  assert.deepEqual(await search('غير موجود'),[]);
  await assert.rejects(save('متحف البحر'));
  const [known,fresh]=await search('متحف');
  assert.equal(known.duplicate,true);
  await assert.rejects(save(known.resultId));
  await search('حديقة');
  await assert.rejects(save(fresh.resultId));
  assert.equal(read().revision,2);
});

test('save sends only scope, revision and selected reference then reads back the list',async()=>{
  const {source,search}=setup();
  const [row]=await search('البحر');
  const save=source.wishSearch.save;
  source.wishSearch.save=body=>{
    assert.deepEqual(body,{...trip,resultId:row.resultId,itemId:undefined});
    return save(body);
  };
  const list=await saveChoice({...trip,source,resultId:row.resultId,title:'untrusted',placeId:'foreign'});
  assert.equal(list.items.at(-1).title,'متحف البحر');
  assert.equal(list.revision,3);
  await assert.rejects(search('متحف'));
});

test('matching preserves the original id, duration and note, with no duplicate row',async()=>{
  const {source,search}=setup();
  const [row]=await search('جولة');
  const itemId='w-2';
  const args={...trip,itemId,source,resultId:row.resultId};
  await assert.rejects(saveChoice({...args,tripId:'other'}));
  await assert.rejects(saveChoice({...args,baseRevision:1}));
  const list=await saveChoice(args);
  assert.equal(list.items.length,2);
  assert.equal(source.wishSearch.needsMatch(itemId),false);
  const {id,duration,note}=list.items[1];
  assert.deepEqual([id,duration,note],[itemId,90,'إن سمح الطقس']);
});

test('wrong trip, stale revision, missing saved item or failed read cannot confirm a write',async()=>{
  const receipt={tripId:trip.tripId,revision:3,itemId:'w-3'};
  const list={...receipt,items:[{id:'w-3'}]};
  const attempt=(reply,fresh)=>saveChoice({...trip,resultId:'ref',source:{
    wishSearch:{save:async()=>reply},get:async()=>fresh,
  }});
  for(const bad of [{tripId:'other'},{revision:2},{itemId:null}]){
    await assert.rejects(attempt({...receipt,...bad},list));
  }
  for(const bad of [{...list,tripId:'other'},{...list,revision:2},{...list,items:[]},null]){
    await assert.rejects(attempt(receipt,bad));
  }
});
