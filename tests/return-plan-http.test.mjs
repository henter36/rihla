import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {assertSchema} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T08:00:00Z');
const trip={id:'trip-return',revision:1,destination:'Madrid',routes:[],days:[{id:'d1',date:'2027-01-15',zone:'Europe/Madrid',start:540,end:1140,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]}]};
const path='/trips/trip-return/return-plan-preview';
const input={baseRevision:1,returnKind:'ground',mode:'taxi',origin:{kind:'selected_place',placeId:'fixture-origin'},destination:{kind:'selected_place',placeId:'fixture-home'}};
async function setup(t,enabled){
 const f=createOwnedSessionFixture({privacyClock:()=>now,returnPlanPreview:enabled});
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 t.after(()=>new Promise(resolve=>f.server.close(resolve)));
 const [a,b]=f.accounts,base='http://127.0.0.1:'+f.server.address().port;
 const call=(owner,url=path,body=input,method='POST')=>fetch(base+url,{method,headers:{...(owner?{Authorization:'Bearer '+owner.token}:{}),...(body!==null?{'Content-Type':'application/json'}:{})},...(body!==null?{body:JSON.stringify(body)}:{})});
 f.inspectOwner(a.id,store=>store.create(structuredClone(trip)));
 return {f,a,b,call};
}
test('return preview remains disabled by default',async t=>{
 const {a,call}=await setup(t,undefined);
 assert.equal((await call(a)).status,404);
});
test('owner fixture returns the proposed preview without changing trip or exposing it to another owner',async t=>{
 const {f,a,b,call}=await setup(t,true);
 const before=f.inspectOwner(a.id,store=>store.exportTravelSnapshot());
 const response=await call(a);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'no-store');
 const result=await response.json();
 assertSchema('ReturnPlanPreview',result);
 assert.equal(result.status,'ready_estimate');
 assert.equal(result.flight,null);
 assert.equal(result.saved,false);
 assert.equal(result.providerMutation,false);
 assert.equal(result.bookingExecuted,false);
 assert.equal(result.options[0].source,'Synthetic fixture');
 assert.deepEqual(f.inspectOwner(a.id,store=>store.exportTravelSnapshot()),before);
 assert.equal((await call(b)).status,404);
 assert.equal((await call(null)).status,401);
 assert.equal((await call(a,path,{...input,baseRevision:2})).status,409);
 assert.equal((await call(a,path,{...input,ownerId:b.id})).status,400);
 assert.equal((await call(a,path+'?ownerId='+b.id)).status,400);
 assert.equal((await call(a,path,{...input,origin:{kind:'current_location',locationConsent:false,latitude:24,longitude:46}})).status,400);
 assert.equal((await call(a,path,{...input,destination:{kind:'selected_place',placeId:'unverified'}})).status,200);
 const unresolved=await (await call(a,path,{...input,destination:{kind:'selected_place',placeId:'unverified'}})).json();
 assert.equal(unresolved.status,'needs_destination');
 await call(a,'/session/logout',null);
 assert.equal((await call(a)).status,401);
});
