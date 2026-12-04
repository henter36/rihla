import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createSupportFixture} from '../server/support-fixture.mjs';

async function setup(t,options={}){
 let now=100000;
 const f=createSupportFixture({...options,clock:()=>now});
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
 assert.equal(v.tripId,h.a.owner.tripId);assert.equal(v.days[0].items.find(i=>i.kind==='booking').title,'Museum');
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

async function handoffRepair(h,p){
 const input=await repairInput(h,p);
 const r=await h.req('staff',p+'/repairs',input,201);
 await h.req('owner',p+'/repair-decision',{repairId:r.id,decision:'review',baseRevision:input.baseRevision});
 return {repairId:r.id,review:p+'/repair-route-review/'+r.id,approve:p+'/repair-approve/'+r.id};
}
async function routeSelection(h,r){
 const t=await h.req('owner',r.review);
 return {tripId:t.tripId,baseRevision:t.baseRevision,fingerprint:t.fingerprint,days:t.days.map(d=>({...d,stops:d.stops.map((s,i)=>({...s,placeId:'fixture-'+i,confirmed:true}))}))};
}
test('complete support repair: owner route review and approval, protected booking and atomic result',async t=>{
 const h=await setup(t),p=await open(h),r=await handoffRepair(h,p);
 const original=h.inspectOwner('owner',s=>s.get(h.a.owner.tripId));
 await h.req('owner',r.approve,{reviewId:'invalid',acceptRepair:true},409);
 for(const who of ['staff','otherOwner','library'])await h.req(who,r.review,undefined,404);
 const selection=await routeSelection(h,r);
 const review=await h.req('owner',r.review,selection);
 assert.equal(review.canApprove,true);assert.ok(review.requests>0);
 await h.req('staff',r.approve,{reviewId:review.reviewId,acceptRepair:true},404);
 await h.req('owner',r.approve,{reviewId:review.reviewId,acceptRepair:false},400);
 assert.deepEqual(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)),original);
 const result=await h.req('owner',r.approve,{reviewId:review.reviewId,acceptRepair:true});
 assert.equal(result.repair.applied,true);assert.equal(result.repair.appliedRevision,2);
 const saved=h.inspectOwner('owner',s=>s.get(h.a.owner.tripId));
 assert.equal(saved.revision,2);assert.equal(saved.days[0].activities.find(a=>a.id==='a2').start,780);
 assert.deepEqual(saved.days[0].activities.find(a=>a.id==='a1'),original.days[0].activities.find(a=>a.id==='a1'));
 assert.deepEqual(saved.routes,[]);
 assert.equal(result.routeEvidencePersisted,false);
 assert.equal((await h.req('owner',p+'/repairs')).repairs[0].status,'applied');
 assert.equal((await h.req('owner',p+'/history')).events.at(-1).action,'repair_applied');
 await h.req('owner',r.approve,{reviewId:review.reviewId,acceptRepair:true},409);
 assert.equal(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)).revision,2);
});
test('repair route reference expires, and stale trip cannot be approved',async t=>{
 const h=await setup(t),p=await open(h),r=await handoffRepair(h,p),selection=await routeSelection(h,r);
 const a=await h.req('owner',r.review,selection);
 h.advance(600001);
 await h.req('owner',r.approve,{reviewId:a.reviewId,acceptRepair:true},409);
 const b=await h.req('owner',r.review,selection);
 h.inspectOwner('owner',s=>{const trip=s.get(h.a.owner.tripId);assert.equal(s.save({...trip,revision:2},1),true)});
 await h.req('owner',r.approve,{reviewId:b.reviewId,acceptRepair:true},409);
 assert.equal(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)).days[0].activities.find(a=>a.id==='a2').start,720);
});
test('blocked route review cannot produce approval reference or write schedule',async t=>{
 const h=await setup(t,{route:async()=>({status:'provider_response',source:'Google Maps',durationMinutes:120})}),p=await open(h),r=await handoffRepair(h,p);
 const blocked=await h.req('owner',r.review,await routeSelection(h,r),422);
 assert.equal(blocked.canApprove,false);assert.equal(blocked.reviewId,undefined);
 await h.req('owner',r.approve,{reviewId:'not-a-review',acceptRepair:true},409);
 assert.equal(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)).revision,1);
});

test('diagnosis is audited, scoped and read-only; conflict candidate follows existing repair gate',async t=>{
 const h=await setup(t),p=await open(h);
 h.inspectOwner('owner',s=>{
  const trip=s.get(h.a.owner.tripId);
  const next=structuredClone(trip);next.revision++;
  next.days[0].activities.find(a=>a.id==='a2').start=610;
  assert.equal(s.save(next,trip.revision),true);
 });
 const original=h.inspectOwner('owner',s=>s.get(h.a.owner.tripId));
 for(const who of ['owner','otherOwner','otherStaff','dispatcher','library'])await h.req(who,p+'/diagnosis',undefined,404);
 const result=await h.req('staff',p+'/diagnosis');
 assert.equal(result.revision,2);assert.equal(result.counts.high,1);assert.equal(result.externalModelUsed,false);
 assert.ok(!JSON.stringify(result).includes('PRIVATE_'));assert.ok(!JSON.stringify(result).includes('SECRET_BOOKING'));
 assert.deepEqual(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)),original);
 assert.ok((await h.req('owner',p+'/access-history')).events.some(e=>e.action==='diagnose_schedule'&&e.outcome==='allowed'));
 const {status,requiresValidation,...input}=result.candidates[0];
 assert.equal(status,'temporal_candidate');assert.equal(requiresValidation,true);
 const proposal=await h.req('staff',p+'/repairs',input,201);assert.equal(proposal.applied,false);
 assert.deepEqual(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)),original);
 await h.req('owner',p+'/revoke',{});
 await h.req('staff',p+'/diagnosis',undefined,404);
 assert.equal((await h.req('auditor',p+'/access-history')).events[0].action,'diagnose_schedule');
});

test('traveler repair context and support progress expose only role-appropriate data',async t=>{
 const h=await setup(t),p=await open(h),r=await handoffRepair(h,p);
 const list=await h.req('owner',p+'/repairs');
 assert.equal(list.repairs[0].activityTitle,'Flexible walk');
 assert.equal(list.repairs[0].date,'2027-01-02');
 assert.equal(list.repairs[0].canContinueRouteReview,true);
 assert.equal(list.repairs[0].canRequestRouteReview,false);
 const progress=await h.req('staff',p+'/repair-progress');
 assert.deepEqual(progress,{counts:{pending:0,rejected:0,handed_off:1,applied:0},caseStatus:'active',containsSchedule:false});
 for(const who of ['otherStaff','otherOwner','owner','dispatcher','library','auditor'])await h.req(who,p+'/repair-progress',undefined,404);
 const review=await h.req('owner',r.review,await routeSelection(h,r));
 await h.req('owner',r.approve,{reviewId:review.reviewId,acceptRepair:true});
 const done=await h.req('staff',p+'/repair-progress');
 assert.equal(done.counts.applied,1);assert.equal(done.counts.handed_off,0);
 assert.ok(!JSON.stringify(done).includes('Flexible walk'));assert.ok(!JSON.stringify(done).includes(h.a.owner.tripId));
 const events=await h.req('owner',p+'/access-history');
 assert.ok(events.events.some(e=>e.action==='repair_progress'&&e.outcome==='allowed'));
 const applied=(await h.req('owner',p+'/repairs')).repairs[0];
 assert.equal(applied.applied,true);assert.equal(applied.canContinueRouteReview,false);
 assert.equal(applied.activityTitle,undefined);
 await h.req('owner',p+'/revoke',{});
 await h.req('staff',p+'/repair-progress',undefined,404);
 assert.equal((await h.req('auditor',p+'/access-history')).events[0].outcome,'denied');
});
test('expired or disabled support cannot fetch repair progress',async t=>{
 const h=await setup(t),p=await open(h,20);
 await h.req('staff',p+'/repair-progress');
 h.advance(20);await h.req('staff',p+'/repair-progress',undefined,404);
 const next=await open(h);h.removeRole('staff');
 await h.req('staff',next+'/repair-progress',undefined,404);
});

test('general owner approval of support handoff records the same result and prevents duplicate cross-path approval',async t=>{
 const h=await setup(t),p=await open(h),r=await handoffRepair(h,p);
 const original=h.inspectOwner('owner',s=>s.get(h.a.owner.tripId));
 const pending=(await h.req('owner',p+'/repairs')).repairs[0];
 const general='/trips/'+h.a.owner.tripId+'/proposals/'+pending.proposalId;
 for(const who of ['staff','otherOwner','library'])await h.req(who,general+'/route-review',undefined,404);
 await h.req('owner',general+'/approve',{},409);
 const separate=await h.req('owner',r.review,await routeSelection(h,r));
 const selection=await routeSelection(h,{review:general+'/route-review'});
 const review=await h.req('owner',general+'/route-review',selection);
 assert.equal(review.canApprove,true);
 await h.req('owner',general+'/route-approve',{reviewId:separate.reviewId},409);
 assert.deepEqual(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)),original);
 const saved=await h.req('owner',general+'/route-approve',{reviewId:review.reviewId});
 assert.equal(saved.trip.revision,2);
 assert.deepEqual(saved.trip.days[0].activities.find(a=>a.id==='a1'),original.days[0].activities.find(a=>a.id==='a1'));
 assert.equal(saved.trip.days[0].activities.find(a=>a.id==='a2').start,780);
 assert.equal((await h.req('staff',p+'/repair-progress')).counts.applied,1);
 assert.equal((await h.req('owner',p+'/repairs')).repairs[0].appliedRevision,2);
 assert.equal((await h.req('owner',p+'/history')).events.filter(e=>e.action==='repair_applied').length,1);
 await h.req('owner',r.approve,{reviewId:separate.reviewId,acceptRepair:true},409);
 await h.req('owner',general+'/route-approve',{reviewId:review.reviewId},409);
 assert.equal(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)).revision,2);
});

test('approval audit failure rolls back general trip write and support result together',async t=>{
 const h=await setup(t),p=await open(h),r=await handoffRepair(h,p);
 const pending=(await h.req('owner',p+'/repairs')).repairs[0];
 const general='/trips/'+h.a.owner.tripId+'/proposals/'+pending.proposalId;
 const review=await h.req('owner',general+'/route-review',await routeSelection(h,{review:general+'/route-review'}));
 h.failApprovalAudit(true);
 await h.req('owner',general+'/route-approve',{reviewId:review.reviewId},500);
 assert.equal(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)).revision,1);
 assert.equal((await h.req('staff',p+'/repair-progress')).counts.applied,0);
 h.failApprovalAudit(false);
 await h.req('owner',general+'/route-approve',{reviewId:review.reviewId});
 assert.equal(h.inspectOwner('owner',s=>s.get(h.a.owner.tripId)).revision,2);
 assert.equal((await h.req('staff',p+'/repair-progress')).counts.applied,1);
});
