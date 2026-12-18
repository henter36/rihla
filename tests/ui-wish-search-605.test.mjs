import {addPlacementWish,withWishlist,matchesPlacement} from '../mobile/ui/wishlist-model.cjs';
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

test('a confirmed write with interrupted readback can be checked again without a second write',async()=>{
  const {source,search}=setup();
  const [row]=await search('حديقة');
  const save=source.wishSearch.save, read=source.get;
  let writes=0, reads=0, retry;
  source.wishSearch.save=body=>{writes+=1;return save(body)};
  source.get=async path=>{
    reads+=1;
    if(reads===1)throw new Error('interrupted');
    return read(path);
  };
  await assert.rejects(saveChoice({...trip,source,resultId:row.resultId},fn=>{retry=fn}),/interrupted/);
  const list=await retry();
  assert.equal(list.items.filter(i=>i.title==='حديقة الميناء').length,1);
  assert.deepEqual([writes,reads],[1,2]);
});

test('a foreign receipt never enables a retry for a different trip',async()=>{
  let retry;
  const source={wishSearch:{save:async()=>({tripId:'other',revision:3,itemId:'w-3'})}};
  await assert.rejects(saveChoice({...trip,source,resultId:'ref'},fn=>{retry=fn}),/wrong receipt/);
  assert.equal(retry,undefined);
});

test('late wishlist responses cannot move across trips or roll back another edit',()=>{
  const program={tripId:trip.tripId,wishlist:{revision:5}};
  const newer={tripId:trip.tripId,revision:6,items:[]};
  assert.equal(withWishlist(program,newer,trip.tripId).wishlist,newer);
  assert.equal(withWishlist(program,newer,'other'),program);
  assert.equal(withWishlist(program,{...newer,tripId:'other'},trip.tripId),program);
  assert.equal(withWishlist(program,{...newer,revision:4},trip.tripId),program);
  assert.equal(withWishlist(null,newer,trip.tripId),null);
});

test('a stale proposal or a proposal for a different wish cannot open route review',()=>{
  const program={tripId:trip.tripId,model:{revision:2},wishlist:{revision:4}};
  const placing={wish:{id:'w-2'},wishItemId:'w-2',result:{...trip,wishlistRevision:4}};
  const proposal={id:'p',baseRevision:2,requiresRouteReview:true,wishlistItemId:'w-2'};
  assert.equal(matchesPlacement(proposal,placing,program),true);
  for(const patch of [{id:null},{baseRevision:1},{requiresRouteReview:false},{wishlistItemId:'w-1'}]){
    assert.equal(matchesPlacement({...proposal,...patch},placing,program),false);
  }
  assert.equal(matchesPlacement(proposal,placing,{...program,tripId:'other'}),false);
  assert.equal(matchesPlacement(proposal,placing,{...program,wishlist:{revision:5}}),false);
});

test('placement starts an unsaved search by title when enabled, and posts only on legacy sources',async()=>{
  const calls=[];
  const source={wishSearch:{},post:async(path,body)=>{calls.push({path,body});return {revision:5}}};
  const candidate={title:'متحف البحر',place:'اسم أدخله المسافر',duration:45};
  const program={tripId:'trip-ist',wishlist:{revision:4}};
  const args={source,program,candidate,searchWish:(item,query)=>calls.push({item,query}),
    updateWishlist:request=>request(),onAdded:()=>calls.push('added')};
  await addPlacementWish(args);
  assert.deepEqual(calls,[{item:null,query:candidate.title}]);
  calls.length=0;
  delete source.wishSearch;
  const list=await addPlacementWish(args);
  assert.deepEqual(list,{revision:5});
  assert.deepEqual(calls,[{path:'/trips/trip-ist/wishlist',body:{baseRevision:4,
    item:{...candidate,candidateId:null,note:null,source:'placement'}}},'added']);
});
