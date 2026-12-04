import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createSupportFixture} from '../server/support-fixture.mjs';

async function setup(t){
 let now=100000;
 const f=createSupportFixture({clock:()=>now});
 t.after(async()=>{if(f.server.listening)await new Promise(r=>f.server.close(r));f.cleanup()});
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 const base='http://127.0.0.1:'+f.server.address().port,a=f.accounts;
 async function req(who,path,data,status=200,headers={}){
  const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(who?{Authorization:'Bearer '+a[who].token}:{}),...headers},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const j=await r.json();assert.equal(r.status,status,JSON.stringify(j));assert.equal(r.headers.get('cache-control'),'no-store');return j;
 }
 return {...f,req,a,advance:n=>now+=n};
}
const root='/support/cases';
async function open(h,duration=1000){
 const c=await h.req('owner',root,{tripId:h.a.owner.tripId,category:'route',duration,allowProposal:true},201);
 await h.req('dispatcher',root+'/'+c.id+'/assign',{staffId:h.a.staff.id,priority:'high'});
 return root+'/'+c.id;
}
test('support HTTP lifecycle: request, assign, read, history, revoke',async t=>{
 const h=await setup(t),p=await open(h);
 const v=await h.req('staff',p+'/schedule');
 assert.equal(v.tripId,h.a.owner.tripId);assert.equal(v.days[0].items.find(i=>i.kind==='activity').title,'Museum');
 assert.ok(!JSON.stringify(v).includes('PRIVATE_'));assert.equal(v.readOnly,true);
 assert.equal((await h.req('owner',p+'/access-history')).events[0].actorId,h.a.staff.id);
 assert.deepEqual((await h.req('owner',p+'/history')).events.map(e=>e.action),['requested','assigned']);
 assert.equal((await h.req('staff',root)).cases.length,1);
 assert.equal((await h.req('owner',p+'/revoke',{})).status,'revoked');
 await h.req('staff',p+'/schedule',undefined,404);
 assert.equal((await h.req('auditor',p+'/access-history')).events[0].outcome,'denied');
});
test('support HTTP roles and forged owner or staff headers cannot bypass authorization',async t=>{
 const h=await setup(t);
 await h.req(null,root,undefined,401);
 await h.req('otherOwner',root,{tripId:h.a.owner.tripId,category:'route'},404);
 await h.req('owner',root,{tripId:h.a.owner.tripId,category:'route',ownerId:h.a.otherOwner.id},400);
 const c=await h.req('owner',root,{tripId:h.a.owner.tripId,category:'route'},201),p=root+'/'+c.id;
 await h.req('staff',p+'/assign',{staffId:h.a.staff.id},404);
 await h.req('staff',p+'/schedule',undefined,404);
 await h.req('dispatcher',p+'/assign',{staffId:h.a.library.id},400);
 await h.req('dispatcher',p+'/assign',{staffId:h.a.staff.id});
 for(const who of ['owner','otherOwner','otherStaff','library','dispatcher'])await h.req(who,p+'/schedule',undefined,404,{'X-Role':'support','X-User-Id':h.a.staff.id});
 await h.req('otherStaff',p,undefined,404);await h.req('staff',p+'/history',undefined,404);
 assert.deepEqual((await h.req('library',root)).cases,[]);
 await h.req('staff',p+'/revoke',{},404);await h.req('staff',p+'/apply',{},404);
 assert.equal((await h.req('staff',p+'/close',{})).status,'closed');
 await h.req('staff',p+'/schedule',undefined,404);
});
test('support HTTP expiry, role removal and session disable stop subsequent access',async t=>{
 const h=await setup(t),p=await open(h,20);
 await h.req('staff',p+'/schedule');h.advance(20);
 await h.req('staff',p+'/schedule',undefined,404);
 const next=await open(h);h.removeRole('staff');await h.req('staff',next+'/schedule',undefined,404);
 h.disable('staff');await h.req('staff',root,undefined,401);
 assert.equal((await h.req('owner',next)).status,'active');
});
