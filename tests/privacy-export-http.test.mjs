import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {PRIVACY_GRACE_MS} from '../server/privacy-requests.mjs';
import {assertSchema} from './contract-response-check.mjs';
test('fixture export HTTP only serves current owner, denies revoked session and expires at seven days',async t=>{
 let now=Date.parse('2027-01-01T08:00:00Z');
 const fixture=createOwnedSessionFixture({privacyClock:()=>now});
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');
 t.after(()=>new Promise(resolve=>fixture.server.close(resolve)));
 const [a,b]=fixture.accounts,base='http://127.0.0.1:'+fixture.server.address().port,path='/me/privacy/requests';
 async function call(token,url,method='GET',body){
  const response=await fetch(base+url,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.equal(response.headers.get('cache-control'),'no-store');
  return {status:response.status,body:await response.json()};
 }
 const receipt=await call(a.token,path,'POST',{kind:'export',confirm:true});
 assert.equal(receipt.status,202);assertSchema('PrivacySummary',receipt.body);
 const request=receipt.body.requests[0],url=path+'/'+request.id+'/export';
 assert.equal(request.status,'completed');
 assert.equal(request.downloadUntil,new Date(now+PRIVACY_GRACE_MS).toISOString());
 const own=await call(a.token,url);
 assert.equal(own.status,200);assertSchema('PrivacyExport',own.body);
 assert.equal(own.body.account.id,a.id);
 assert.equal((await call(b.token,url)).status,404);
 assert.equal((await call(null,url)).status,401);
 const another=await call(b.token,path,'POST',{kind:'export',confirm:true});
 const otherUrl=path+'/'+another.body.requests[0].id+'/export';
 assert.equal((await call(b.token,'/session/logout','POST')).status,200);
 assert.equal((await call(b.token,otherUrl)).status,401);
 now+=PRIVACY_GRACE_MS;
 assert.equal((await call(a.token,url)).status,410);
 assert.equal((await call(a.token,otherUrl)).status,404);
});
