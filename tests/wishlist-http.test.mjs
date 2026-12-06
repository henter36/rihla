import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {createFixtureServer} from '../server/device-fixture.mjs';
import {assertCurrentResponse,assertSchema} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T08:00:00Z');
const trip={id:'fixture-trip',revision:7,days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',start:540,end:1080,mode:'walk',activities:[]}],routes:[]};
function client(base,token){
 return async (path,method='GET',body)=>{
  const response=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.equal(response.headers.get('cache-control'),'no-store');
  return {status:response.status,data:await response.json()};
 };
}
test('real owned HTTP wishlist routes isolate owners and revisions and export the saved list',async t=>{
 const f=createOwnedSessionFixture({privacyClock:()=>now});
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 t.after(()=>new Promise(resolve=>f.server.close(resolve)));
 const [a,b]=f.accounts,base='http://127.0.0.1:'+f.server.address().port,own=client(base,a.token),other=client(base,b.token),path='/trips/fixture-trip/wishlist';
 f.inspectOwner(a.id,store=>store.create(trip));
 const empty=await own(path);
 assert.equal(empty.status,200);assertCurrentResponse('readWishlist',200,empty.data);
 assert.deepEqual(empty.data,JSON.parse(readFileSync(new URL('../contracts/examples/current/wishlist.json',import.meta.url),'utf8')));
 assert.equal((await other(path)).status,404);
 const input={baseRevision:0,item:{title:'Museum',place:'Museum Square',duration:60,source:'placement'}};
 const added=await own(path,'POST',input);
 assert.equal(added.status,201);assertCurrentResponse('addWishlistItem',201,added.data);
 assert.equal(added.data.items[0].addedAt,new Date(now).toISOString());
 assert.equal((await own(path,'POST',input)).status,409);
 assert.equal((await other(path,'POST',input)).status,404);
 const id=added.data.items[0].id;
 assert.equal((await other(path+'/'+id+'?baseRevision=1','DELETE')).status,404);
 assert.equal((await own(path+'/'+id+'?baseRevision=0','DELETE')).status,409);
 const receipt=await own('/me/privacy/requests','POST',{kind:'export',confirm:true});
 assert.equal(receipt.status,202);
 const exported=await own('/me/privacy/requests/'+receipt.data.requests[0].id+'/export');
 assert.equal(exported.status,200);assertSchema('PrivacyExport',exported.data);
 assert.deepEqual(exported.data.trips[0].wishlist,added.data);
 const removed=await own(path+'/'+id+'?baseRevision=1','DELETE');
 assert.equal(removed.status,200);assertCurrentResponse('removeWishlistItem',200,removed.data);
 assert.deepEqual(removed.data,{tripId:trip.id,revision:2,items:[]});
 assert.deepEqual(f.inspectOwner(a.id,store=>store.get(trip.id)),trip);
 assert.equal((await own('/session/logout','POST')).status,200);
 assert.equal((await own(path)).status,401);
});
test('device fixture exposes the same real wishlist contract without changing its itinerary',async t=>{
 const f=createFixtureServer({now});
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 t.after(()=>new Promise(resolve=>f.server.close(resolve)));
 const call=client('http://127.0.0.1:'+f.server.address().port,f.token),path='/trips/fixture-trip',before=await call(path);
 const added=await call(path+'/wishlist','POST',{baseRevision:0,item:{title:'Walk',place:'Park'}});
 assert.equal(added.status,201);assertCurrentResponse('addWishlistItem',201,added.data);
 const removed=await call(path+'/wishlist/'+added.data.items[0].id+'?baseRevision=1','DELETE');
 assert.equal(removed.status,200);assertCurrentResponse('removeWishlistItem',200,removed.data);
 assert.deepEqual((await call(path)).data,before.data);
});
