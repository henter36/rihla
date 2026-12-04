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

async function repairInput(h,p,kind='move',title='Flexible walk'){
 const view=await h.req('staff',p+'/schedule'),day=view.days[0],item=day.items.find(i=>i.title===title);
 return {kind,baseRevision:view.revision,dayAlias:day.id,itemAlias:item.id,reason:'timing',...(kind==='move'?{start:780}:{})};
}
test('support repair handoff preserves trip and protected booking; owner alone receives route-review proposal',async t=>{
 const h=await setup(t),p=await open(h),input=await repairInput(h,p);
 const original=h.inspectOwner('owner',s=>s.get(h.a.owner.tripId));
 const proposed=await h.req('staff',p+'/repairs',input,201);
 assert.equal(proposed.applied,false);assert.equal(proposed.routeReviewRequired,true);
 assert.equal(proposed.beforeStart,720);assert.equal(proposed.start,780);
 assert.ok(!JSON.stringify(proposed).includes('PRIVATE_'));
 assert.deepEqual(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)),original);
 for(const who of ['staff','otherOwner','library'])await h.req(who,p+'/repair-decision',{repairId:proposed.id,decision:'review',baseRevision:1},404);
 const list=await h.req('owner',p+'/repairs');assert.equal(list.repairs[0].canRequestRouteReview,true);
 const handoff=await h.req('owner',p+'/repair-decision',{repairId:proposed.id,decision:'review',baseRevision:1});
 assert.equal(handoff.status,'handed_off');assert.equal(handoff.applied,false);
 const stored=h.inspectOwner('owner',s=>s.getProposal(handoff.proposalId,h.a.owner.tripId));
 assert.equal(stored.requiresRouteReview,true);
 assert.equal(stored.next.days[0].activities.find(a=>a.id==='a2').start,780);
 assert.deepEqual(stored.next.days[0].activities.find(a=>a.id==='a1'),original.days[0].activities.find(a=>a.id==='a1'));
 assert.equal(h.inspectOwner('otherOwner',s=>s.getProposal(handoff.proposalId,h.a.owner.tripId)),null);
 assert.deepEqual(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)),original);
 assert.equal((await h.req('owner',p+'/repairs')).repairs[0].proposalId,handoff.proposalId);
 await h.req('owner',p+'/repair-decision',{repairId:proposed.id,decision:'review',baseRevision:1},409);
});
test('support rejects protected, overlapping, unauthorized and stale repairs',async t=>{
 const h=await setup(t),p=await open(h),input=await repairInput(h,p);
 const protectedInput=await repairInput(h,p,'remove','Museum');
 await h.req('staff',p+'/repairs',protectedInput,409);
 await h.req('staff',p+'/repairs',{...input,start:610},409);
 await h.req('otherStaff',p+'/repairs',input,404);
 await h.req('staff',p+'/repairs',{...input,activityId:'a2'},400);
 const proposal=await h.req('staff',p+'/repairs',input,201);
 h.inspectOwner('owner',s=>{const trip=s.get(h.a.owner.tripId);assert.equal(s.save({...trip,revision:2},1),true)});
 await h.req('staff',p+'/repairs',input,409);
 assert.equal((await h.req('owner',p+'/repairs')).repairs[0].status,'stale');
 await h.req('owner',p+'/repair-decision',{repairId:proposal.id,decision:'review',baseRevision:1},409);
});
test('read-only, rejected and revoked cases cannot hand off repairs',async t=>{
 const h=await setup(t);
 const c=await h.req('owner',root,{tripId:h.a.owner.tripId,category:'route',allowProposal:false},201);
 const first=root+'/'+c.id;
 await h.req('dispatcher',first+'/assign',{staffId:h.a.staff.id});
 await h.req('staff',first+'/repairs',await repairInput(h,first),404);
 await h.req('owner',first+'/revoke',{});
 const p=await open(h),input=await repairInput(h,p,'remove');
 const a=await h.req('staff',p+'/repairs',input,201);
 assert.equal((await h.req('owner',p+'/repair-decision',{repairId:a.id,decision:'reject',baseRevision:1})).status,'rejected');
 await h.req('owner',p+'/repair-decision',{repairId:a.id,decision:'review',baseRevision:1},409);
 const b=await h.req('staff',p+'/repairs',input,201);
 await h.req('owner',p+'/revoke',{});
 await h.req('staff',p+'/repairs',input,404);
 await h.req('owner',p+'/repair-decision',{repairId:b.id,decision:'review',baseRevision:1},409);
});
