import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import {createAdminListener} from '../server/admin-listener.mjs';
import {createFixtureIdentity} from '../server/admin-identity.mjs';
const token='a'.repeat(64);
function sessions(){
 const map=new Map();let n=0;
 return {provision(){},issue(id){const t=(++n).toString(16).padStart(64,'0');map.set(t,id);return {token:t}},resolve(t){return map.has(t)?{id:map.get(t)}:null},disable(id){for(const [t,owner] of map)if(owner===id)map.delete(t)}};
}
test('one directory re-resolves the same identity, copies roles and revokes access',()=>{
 const identity=createFixtureIdentity(sessions());
 const a=identity.provision(['library_approver','support_dispatch']);
 const req={headers:{authorization:'Bearer '+a.token},headersDistinct:{authorization:['Bearer '+a.token]}};
 const p=identity.resolvePrincipal(req);assert.equal(p.id,a.id);assert.deepEqual(p.roles,['library_approver','support_dispatch']);
 p.roles.push('admin');assert.equal(identity.lookupStaff(a.id).roles.includes('admin'),false);
 identity.removeRole(a.id);assert.deepEqual(identity.resolvePrincipal(req).roles,[]);
 identity.disable(a.id);assert.equal(identity.resolvePrincipal(req),null);
});
test('duplicate bearer headers fail closed',()=>{
 const identity=createFixtureIdentity(sessions()),a=identity.provision(['support']);
 const auth='Bearer '+a.token;
 assert.equal(identity.resolvePrincipal({headers:{authorization:auth},headersDistinct:{authorization:[auth,auth]}}),null);
});
test('listener routes original bearer to both handlers, serves secured assets, leaves metrics absent',async t=>{
 const calls=[];
 const handle=area=>(req,res)=>{calls.push([area,req.headers.authorization]);res.end(area)};
 const server=createAdminListener({libraryHandler:handle('library'),supportHandler:handle('support'),assets:new Map([['/console/',{body:'synthetic',type:'text/html'}]])});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 const get=(path,headers={})=>fetch(base+path,{headers:{Authorization:'Bearer '+token,...headers}});
 const asset=await get('/console/');assert.equal(await asset.text(),'synthetic');assert.match(asset.headers.get('content-security-policy'),/script-src 'self'/);assert.equal(asset.headers.get('x-content-type-options'),'nosniff');assert.equal(asset.headers.get('referrer-policy'),'no-referrer');
 assert.equal(await (await get('/library/me')).text(),'library');assert.equal(await (await get('/support/me')).text(),'support');
 assert.deepEqual(calls,[['library','Bearer '+token],['support','Bearer '+token]]);
 assert.equal((await get('/admin/metrics')).status,404);
 assert.equal((await get('/support/me',{'Sec-Fetch-Site':'cross-site'})).status,403);
 const rebinding=await new Promise((resolve,reject)=>http.get(base+'/library/me',{headers:{Host:'evil.invalid'}},res=>{res.resume();resolve(res.statusCode)}).on('error',reject));
 assert.equal(rebinding,403);
 assert.equal(calls.length,2);
});
