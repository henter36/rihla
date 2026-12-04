import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSupportCases} from '../server/support-cases.mjs';
import {authorizeSchedule,SUPPORT_MAX_DURATION_MS} from '../server/schedule-access.mjs';

const a={id:'owner_A',roles:['traveler']},b={id:'owner_B',roles:['traveler']},
 staff={id:'staff_A',roles:['support'],enabled:true},other={id:'staff_B',roles:['support'],enabled:true},
 dispatcher={id:'dispatcher',roles:['support_dispatch']},library={id:'library',roles:['library']},
 auditor={id:'auditor',roles:['support_audit']};
const trip=id=>({id,revision:1,days:[],routes:[]});
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-support-')),path=join(dir,'owned.sqlite');
 const aa=openOwnedStore(path,{ownerId:a.id}),bb=openOwnedStore(path,{ownerId:b.id});
 aa.create(trip('trip_A'));bb.create(trip('trip_B'));aa.close();bb.close();
 let now=100000;
 const staffMap=new Map([[staff.id,staff],[other.id,other],[library.id,{...library,enabled:true}],['disabled',{id:'disabled',roles:['support'],enabled:false}]]);
 const options={clock:()=>now,lookupStaff:id=>staffMap.get(id)};
 let cases=openSupportCases(path,options);
 t.after(()=>{cases.close();rmSync(dir,{recursive:true,force:true})});
 return {path,get cases(){return cases},get now(){return now},advance:n=>now+=n,reopen(){cases.close();cases=openSupportCases(path,options)}};
}
test('only owner can request a case for their own trip; category and lifetime validated',t=>{
 const h=setup(t),s=h.cases;
 assert.throws(()=>s.request(b,{tripId:'trip_A',category:'route'}),{code:'SUPPORT_TRIP_NOT_FOUND'});
 assert.throws(()=>s.request(library,{tripId:'trip_A',category:'route'}),{code:'SUPPORT_FORBIDDEN'});
 for(const input of [{category:'raw text'},{duration:SUPPORT_MAX_DURATION_MS+1},{allowProposal:'yes'}])
  assert.throws(()=>s.request(a,{tripId:'trip_A',category:'route',...input}),{code:'SUPPORT_INPUT_INVALID'});
 const c=s.request(a,{tripId:'trip_A',category:'route'});
 assert.equal(c.status,'pending');assert.equal(c.staffId,null);assert.deepEqual(c.scopes,['read_schedule']);
 assert.throws(()=>s.request(a,{tripId:'trip_A',category:'technical'}),{code:'SUPPORT_CASE_ALREADY_OPEN'});
 assert.equal(s.get(b,c.id),null);assert.equal(s.get(library,c.id),null);assert.equal(s.get(staff,c.id),null);
 assert.equal(s.get(dispatcher,c.id).id,c.id);
});
test('dispatcher assigns enabled support staff only; grant matches access policy and is scoped',t=>{
 const h=setup(t),s=h.cases,c=s.request(a,{tripId:'trip_A',category:'schedule',allowProposal:true});
 assert.throws(()=>s.assign(staff,c.id,staff.id),{code:'SUPPORT_FORBIDDEN'});
 for(const target of ['unknown',library.id,'disabled'])assert.throws(()=>s.assign(dispatcher,c.id,target),{code:'SUPPORT_STAFF_INVALID'});
 const assigned=s.assign(dispatcher,c.id,staff.id,{priority:'high'});
 assert.equal(assigned.status,'active');assert.equal(assigned.priority,'high');assert.equal(assigned.staffId,staff.id);
 assert.equal(s.get(other,c.id),null);assert.equal(s.list(other).length,0);assert.equal(s.list(library).length,0);
 assert.equal(s.list(staff)[0].id,c.id);assert.equal(s.list(a)[0].id,c.id);
 const check=(principal,action,tripId='trip_A')=>authorizeSchedule({principal,trip:{id:tripId,ownerId:a.id},grant:assigned,action,now:h.now,writeAudit:()=>true}).allowed;
 assert.equal(check(staff,'read_schedule'),true);assert.equal(check(staff,'propose_schedule'),true);
 assert.equal(check(staff,'apply_schedule'),false);assert.equal(check(staff,'read_schedule','trip_B'),false);
 assert.equal(check(other,'read_schedule'),false);
 assert.throws(()=>s.assign(dispatcher,c.id,other.id),{code:'SUPPORT_CASE_NOT_ASSIGNABLE'});
});
test('revocation, closing and expiry remove active grant; persist after reopen',t=>{
 const h=setup(t);let s=h.cases;
 const c=s.request(a,{tripId:'trip_A',category:'route',duration:100});
 s.assign(dispatcher,c.id,staff.id);
 assert.throws(()=>s.end(other,c.id,'close'),{code:'SUPPORT_FORBIDDEN'});
 assert.throws(()=>s.end(staff,c.id,'revoke'),{code:'SUPPORT_FORBIDDEN'});
 assert.equal(s.end(a,c.id,'revoke').status,'revoked');
 h.reopen();s=h.cases;assert.equal(s.get(staff,c.id).status,'revoked');
 const next=s.request(a,{tripId:'trip_A',category:'route',duration:100});
 s.assign(dispatcher,next.id,staff.id);assert.equal(s.end(staff,next.id,'close').status,'closed');
 const exp=s.request(a,{tripId:'trip_A',category:'technical',duration:20});
 s.assign(dispatcher,exp.id,staff.id);h.advance(20);
 assert.equal(s.get(staff,exp.id).status,'expired');
 assert.throws(()=>s.end(a,exp.id,'close'),{code:'SUPPORT_CASE_INACTIVE'});
 assert.equal(s.request(a,{tripId:'trip_A',category:'other'}).status,'pending');
});
test('case lifecycle audit is durable and only owner or auditor reads it',t=>{
 const h=setup(t),s=h.cases,c=s.request(a,{tripId:'trip_A',category:'booking_status'});
 s.assign(dispatcher,c.id,staff.id);s.end(staff,c.id,'close');h.reopen();
 const events=h.cases.history(a,c.id);
 assert.deepEqual(events.map(e=>e.action),['requested','assigned','closed']);
 assert.deepEqual(events.map(e=>e.actorId),[a.id,dispatcher.id,staff.id]);
 assert.deepEqual(h.cases.history(auditor,c.id),events);
 for(const p of [b,staff,library,dispatcher])assert.deepEqual(h.cases.history(p,c.id),[]);
 assert.deepEqual(Object.keys(events[0]).sort(),['action','actorId','at']);
});
test('failure to persist audit rolls back request and assignment',t=>{
 const h=setup(t),s=h.cases,raw=new DatabaseSync(h.path);
 try{
  raw.exec("CREATE TRIGGER fail_support_audit BEFORE INSERT ON support_audit BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.throws(()=>s.request(a,{tripId:'trip_A',category:'route'}));assert.deepEqual(s.list(a),[]);
  raw.exec('DROP TRIGGER fail_support_audit');
  const c=s.request(a,{tripId:'trip_A',category:'route'});
  raw.exec("CREATE TRIGGER fail_support_audit BEFORE INSERT ON support_audit BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.throws(()=>s.assign(dispatcher,c.id,staff.id));assert.equal(s.get(a,c.id).status,'pending');
 }finally{raw.close()}
});
