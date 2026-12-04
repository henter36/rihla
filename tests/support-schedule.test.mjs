import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSupportCases} from '../server/support-cases.mjs';
const owner={id:'owner_A',roles:['traveler']},otherOwner={id:'owner_B',roles:['traveler']},
 staff={id:'staff_A',roles:['support'],enabled:true},otherStaff={id:'staff_B',roles:['support'],enabled:true},
 dispatch={id:'dispatch',roles:['support_dispatch']},library={id:'library',roles:['library']},auditor={id:'auditor',roles:['support_audit']};
const trip={id:'trip_A',revision:1,days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',startPlace:'PRIVATE_HOME',endPlace:'PRIVATE_HOTEL',start:540,end:1080,mode:'walk',activities:[{id:'booking:'+JSON.stringify(['fixture','SECRET_BOOKING']),title:'Museum',place:'PRIVATE_PLACE',start:600,duration:30,fixed:true,bookingKey:JSON.stringify(['fixture','SECRET_BOOKING']),bookingEvidence:'user'}]}],routes:[]};
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-support-read-')),path=join(dir,'owned.sqlite');
 const store=openOwnedStore(path,{ownerId:owner.id});
 store.create(trip);store.addNote(trip.id,{baseRevision:1,dayId:'d1',text:'SECRET_NOTE'},'n1');store.close();
 const staffMap=new Map([[staff.id,staff],[otherStaff.id,otherStaff]]);
 let now=100000;
 const options={clock:()=>now,lookupStaff:id=>staffMap.get(id)};
 let cases=openSupportCases(path,options);
 t.after(()=>{cases.close();rmSync(dir,{recursive:true,force:true})});
 return {path,get cases(){return cases},advance:n=>now+=n,disable:()=>staffMap.set(staff.id,{...staff,enabled:false}),reopen(){cases.close();cases=openSupportCases(path,options)}};
}
function active(s,duration=1000){
 const c=s.request(owner,{tripId:trip.id,category:'route',duration});
 return s.assign(dispatch,c.id,staff.id);
}
test('assigned support can read schedule with strict projection and durable audit',t=>{
 const h=setup(t),c=active(h.cases),view=h.cases.readSchedule(staff,c.id);
 assert.equal(view.tripId,trip.id);assert.equal(view.revision,2);
 assert.equal(view.readOnly,true);assert.equal(view.placesRedacted,true);
 const booking=view.days[0].items.find(i=>i.kind==='booking');
 assert.equal(booking.title,'Museum');assert.equal(booking.protected,true);assert.equal(booking.start,600);
 assert.equal(view.days[0].items.filter(i=>i.kind==='transition').length,2);
 for(const secret of ['PRIVATE_HOME','PRIVATE_HOTEL','PRIVATE_PLACE','SECRET_BOOKING','SECRET_NOTE'])assert.ok(!JSON.stringify(view).includes(secret));
 h.reopen();assert.equal(h.cases.accessHistory(owner,c.id)[0].outcome,'allowed');
 assert.equal(h.cases.accessHistory(owner,c.id)[0].actorId,staff.id);
});
test('wrong staff, dispatcher, library, owner and unknown case denied and audited',t=>{
 const h=setup(t),s=h.cases,c=active(s);
 for(const principal of [otherStaff,dispatch,library,owner,otherOwner])assert.throws(()=>s.readSchedule(principal,c.id),{code:'SUPPORT_FORBIDDEN'});
 assert.throws(()=>s.readSchedule(staff,'unknown_case'),{code:'SUPPORT_FORBIDDEN'});
 assert.equal(s.accessHistory(auditor,c.id).length,5);
 assert.ok(s.accessHistory(auditor,c.id).every(e=>e.outcome==='denied'));
 assert.equal(s.accessHistory(auditor,'unknown_case')[0].outcome,'denied');
 for(const principal of [owner,otherOwner,staff,dispatch,library])assert.deepEqual(s.accessHistory(principal,c.id),[]);
});
test('live revocation, expiration and disabled staff block subsequent reads',t=>{
 const h=setup(t),s=h.cases,c=active(s);
 s.readSchedule(staff,c.id);s.end(owner,c.id,'revoke');
 assert.throws(()=>s.readSchedule(staff,c.id),{code:'SUPPORT_FORBIDDEN'});
 const second=active(s,20);h.advance(20);
 assert.throws(()=>s.readSchedule(staff,second.id),{code:'SUPPORT_FORBIDDEN'});
 const third=active(s);h.disable();
 assert.throws(()=>s.readSchedule(staff,third.id),{code:'SUPPORT_FORBIDDEN'});
});
test('audit failure blocks disclosure; traveler revocation survives primary audit failure',t=>{
 const h=setup(t),s=h.cases,c=active(s),raw=new DatabaseSync(h.path);
 try{
  raw.exec("CREATE TRIGGER fail_access BEFORE INSERT ON support_access_audit BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.throws(()=>s.readSchedule(staff,c.id),{code:'SUPPORT_AUDIT_UNAVAILABLE'});
  assert.deepEqual(s.accessHistory(auditor,c.id),[]);
  raw.exec('DROP TRIGGER fail_access');
  raw.exec("CREATE TRIGGER fail_lifecycle BEFORE INSERT ON support_audit BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  const revoked=s.end(owner,c.id,'revoke');assert.equal(revoked.status,'revoked');assert.equal(revoked.auditStatus,'fallback_recorded');
  h.reopen();assert.equal(h.cases.get(owner,c.id).status,'revoked');
  assert.throws(()=>h.cases.readSchedule(staff,c.id),{code:'SUPPORT_FORBIDDEN'});
  assert.equal(h.cases.history(owner,c.id).at(-1).action,'revoked');
 }finally{raw.close()}
});
