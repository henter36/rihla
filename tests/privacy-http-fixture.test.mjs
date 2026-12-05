import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {createServer} from '../server/index.mjs';
import {openStore} from '../server/store.mjs';
import {assertSchema} from './contract-response-check.mjs';

async function listen(server,t){
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 return 'http://127.0.0.1:'+server.address().port;
}
async function call(base,path,token,method='GET',body){
 const response=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
 assert.equal(response.headers.get('cache-control'),'no-store');
 return {status:response.status,body:await response.json()};
}
test('fixture privacy summary and receipts are isolated and require a live session',async t=>{
 const fixture=createOwnedSessionFixture();
 const base=await listen(fixture.server,t),[a,b]=fixture.accounts;
 const path='/me/privacy',requests=path+'/requests';
 const initial=await call(base,path,a.token);
 assert.equal(initial.status,200);
 assertSchema('PrivacySummary',initial.body);
 assert.deepEqual(initial.body.requests,[]);
 assert.deepEqual(initial.body.integrations,[]);
 assert.match(initial.body.storage.location,/اختبار/);
 const receipt=await call(base,requests,a.token,'POST',{kind:'delete',confirm:true});
 assert.equal(receipt.status,202);
 assertSchema('PrivacySummary',receipt.body);
 assert.equal(receipt.body.requests.length,1);
 assert.equal(receipt.body.requests[0].status,'received');
 assert.equal((await call(base,requests,a.token,'POST',{kind:'delete',confirm:true})).status,409);
 assert.equal((await call(base,requests,a.token,'POST',{kind:'export',confirm:false})).status,400);
 assert.equal((await call(base,requests,a.token,'POST',{kind:'export',confirm:true,ownerId:b.id})).status,400);
 const other=await call(base,path+'?ownerId='+a.id,b.token);
 assert.deepEqual(other.body.requests,[]);
 assert.equal((await call(base,requests,b.token,'POST',{kind:'export',confirm:true})).status,202);
 assert.deepEqual((await call(base,path,a.token)).body.requests,receipt.body.requests);
 assert.equal((await call(base,path+'/integrations/mail/revoke',a.token,'POST',{confirm:true})).status,404);
 assert.equal((await call(base,path,null)).status,401);
 assert.equal((await call(base,'/session/logout',a.token,'POST')).status,200);
 assert.equal((await call(base,path,a.token)).status,401);
 assert.equal((await call(base,requests,a.token,'POST',{kind:'export',confirm:true})).status,401);
 assert.equal((await call(base,path,b.token)).status,200);
});
test('shared development token does not activate privacy even with fixture switch',async t=>{
 const store=openStore(':memory:'),token='synthetic-no-privacy-token';
 t.after(()=>store.close());
 const base=await listen(createServer({store,env:{},token,enableFixturePrivacy:true,fetcher:async()=>{throw Error('no network')}}),t);
 assert.equal((await call(base,'/me/privacy',token)).status,404);
 assert.equal((await call(base,'/me/privacy/requests',token,'POST',{kind:'delete',confirm:true})).status,404);
});
