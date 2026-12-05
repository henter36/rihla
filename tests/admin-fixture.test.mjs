import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createAdminFixture} from '../server/admin-fixture.mjs';
import {reviewQueue,sectionsFor} from '../admin/console-model.mjs';
const now=Date.parse('2027-01-03T12:00:00Z');
async function setup(t){
 const fixture=createAdminFixture({clock:()=>now});
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');
 t.after(async()=>{await new Promise(r=>fixture.server.close(r));fixture.cleanup()});
 const base='http://127.0.0.1:'+fixture.server.address().port;
 async function req(name,path,data,status=200,extra={}){
  const response=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{...(name?{Authorization:'Bearer '+fixture.accounts[name].token}:{}),...(data===undefined?{}:{'Content-Type':'application/json'}),...extra},...(data===undefined?{}:{body:JSON.stringify(data)})});
  assert.equal(response.status,status,path);assert.equal(response.headers.get('cache-control'),'no-store');
  return response.json();
 }
 return {...fixture,base,req};
}
test('one staff session reads actual library and support queues, without granting self approval or case access',async t=>{
 const h=await setup(t);
 const library=await h.req('combined','/library/me'),support=await h.req('combined','/support/me');
 assert.equal(library.id,support.id);assert.equal(library.id,h.accounts.combined.id);
 assert.deepEqual(library.roles,['library_editor','library_approver']);
 assert.ok(support.roles.includes('support_dispatch'));
 assert.deepEqual(sectionsFor({library,support}).map(s=>s.id),['overview','queue','library','support']);
 const draft=await h.req('combined','/library/drafts',h.batch('pending-visit'),201);
 const pending=await h.req('owner','/support/cases',{tripId:h.accounts.owner.tripId,category:'route'},201);
 const drafts=await h.req('combined','/library/drafts'),cases=await h.req('combined','/support/cases');
 assert.equal(drafts.items[0].id,draft.id);assert.equal(cases.cases[0].id,pending.id);
 const rows=reviewQueue({drafts,cases,me:library.id,now});
 assert.equal(rows.length,2);assert.equal(rows[0].blocked,'يحتاج معتمدًا غيرك');
 const decision={decision:'approve',reason:'source_verified'};
 await h.req('combined','/library/drafts/'+draft.id+'/decision',decision,403);
 assert.equal((await h.req('combined','/library/drafts')).items[0].status,'pending');
 assert.equal((await h.req('approver','/library/drafts/'+draft.id+'/decision',decision)).published,true);
 await h.req('approver','/support/cases/'+pending.id+'/assign',{staffId:h.accounts.staff.id},404);
 await h.req('dispatcher','/library/drafts',undefined,404,{'X-Role':'library_approver'});
 await h.req('combined','/support/cases/'+pending.id+'/assign',{staffId:h.accounts.staff.id});
 await h.req('combined','/support/cases/'+pending.id+'/schedule',undefined,404);
 assert.equal((await h.req('staff','/support/cases/'+pending.id+'/schedule')).readOnly,true);
});
test('same session revocation affects both APIs and assets are restricted to a fixed same-origin allowlist',async t=>{
 const h=await setup(t);
 for(const path of ['/console/','/console/console.css','/console/console.mjs','/console/console-model.mjs','/library-admin/','/library-admin/library.css','/library-admin/library.mjs','/library-admin/library-forms.mjs','/admin/','/admin/support.css','/admin/support.mjs']){
  const r=await fetch(h.base+path);assert.equal(r.status,200,path);
  assert.match(r.headers.get('content-security-policy'),/script-src 'self'/);assert.equal(r.headers.get('referrer-policy'),'no-referrer');assert.equal(r.headers.get('x-content-type-options'),'nosniff');
  assert.ok(!(await r.text()).includes(h.accounts.combined.token));
 }
 await h.req(null,'/library/me',undefined,401);await h.req(null,'/support/me',undefined,401);
 const metrics=await h.req('combined','/admin/metrics?range=1d');
 assert.equal(metrics.range,'1d');assert.ok(Object.values(metrics.metrics).every(x=>x===null));
 assert.equal(metrics.qualityAudit.auditedStops,0);
 await h.req('metricsReader','/admin/metrics');
 await h.req('approver','/admin/metrics',undefined,403);
 await h.req('approver','/admin/metrics',undefined,403,{'X-Role':'metrics_read'});
 await h.req(null,'/admin/metrics',undefined,401);
 await h.req('combined','/console/unknown.js',undefined,404);
 h.removeRole('combined');
 await h.req('combined','/admin/metrics',undefined,403);
 await h.req('combined','/library/me',undefined,404);
 assert.deepEqual((await h.req('combined','/support/cases')).cases,[]);
 h.disable('combined');
 await h.req('combined','/admin/metrics',undefined,401);
 await h.req('combined','/library/me',undefined,401);await h.req('combined','/support/me',undefined,401);
});
