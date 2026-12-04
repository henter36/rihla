import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openFixturePublicIndex as openPublicIndex} from '../server/public-index.mjs';
const DAY=86400000,now=Date.parse('2027-01-01T00:00:00Z');
const policies=['one','two','three'].map(id=>({id,host:id+'.example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:true}));
const policy={version:1,policies};
const editor={id:'editor',roles:['library_editor']},approver={id:'approver',roles:['library_approver']},auditor={id:'auditor',roles:['library_audit']};
const dates={startDate:'2027-01-02',endDate:'2027-01-03'},accept={decision:'approve',confirmScope:true};
const v=(id,key='museum',checkedAt='2027-01-01T00:00:00Z')=>({policyId:id,sourceKey:key,destination:'City',name:'Museum',aliases:[],city:'City',country:'ES',sourceUrl:'https://'+id+'.example.org/culture/'+key,checkedAt});
const batch=(venues=[],sessions=[])=>({version:1,venues,sessions});
const session=(venueId,date)=>({policyId:'one',sourceKey:'event',destination:'City',name:'Workshop',venueId,date,zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://one.example.org/culture/event',checkedAt:'2027-01-01T00:00:00Z'});
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-exclude-')),path=join(dir,'index.sqlite');let n=now,db=openPublicIndex(path,policy,{clock:()=>n});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 return {path,get db(){return db},advance:ms=>n+=ms,reopen(p=policy){db.close();db=openPublicIndex(path,p,{clock:()=>n})},
  propose(itemId,reason='safety_review',until='2027-01-05T00:00:00Z'){return db.proposeExclusion(editor,{itemId,reason,until})},
  exclude(itemId){const p=this.propose(itemId);db.decideExclusion(approver,p.id,accept);return p.id},
  link(leftId,rightId){const r=db.proposeIdentityLink(editor,{leftId,rightId,basis:'verified_branch_identity'});return db.decideIdentityLink(approver,r.id,{decision:'approve',confirmSameEntity:true}).canonicalId}
 };
}
test('independent exclusion suppresses only matched identity and its sessions, not same-name branch',t=>{
 const h=setup(t),[a,b,c]=h.db.importBatch(batch([v('one'),v('two'),v('one','branch')])).venues;
 h.link(a,b);
 const [s1,s2]=h.db.importBatch(batch([],[session(a,'2027-01-02'),session(c,'2027-01-02')])).sessions;
 const p=h.propose(a);
 assert.equal(p.memberCount,2);assert.equal(h.db.lookup('City',dates).venues.length,3);
 assert.throws(()=>h.db.decideExclusion({...editor,roles:['library_approver']},p.id,accept),{code:'INDEX_SELF_APPROVAL_FORBIDDEN'});
 assert.throws(()=>h.db.decideExclusion(approver,p.id,{decision:'approve'}),{code:'INDEX_EXCLUSION_INVALID'});
 const r=h.db.decideExclusion(approver,p.id,accept);assert.equal(r.existingBookingsChanged,false);
 h.reopen();
 const q=h.db.lookup('City',dates);
 assert.deepEqual(q.venues.map(x=>x.id),[c]);assert.deepEqual(q.sessions.map(x=>x.id),[s2]);assert.equal(q.hints.length,1);
 assert.equal(h.db.recommendationEligibility(s1).status,'excluded');assert.equal(h.db.recommendationEligibility(b).status,'excluded');
 assert.equal(h.db.recommendationEligibility(c).status,'not_excluded');
 assert.equal(h.db.recommendationEligibility('venue:'+'0'.repeat(64)).status,'unknown');
 assert.equal(h.db.listExclusions(approver).active[0].members.length,2);
 h.db.revokeExclusion(approver,p.id);assert.equal(h.db.lookup('City',dates).venues.length,3);
 assert.equal(h.db.reviewHistory(auditor).filter(x=>x.action==='exclusion_revoked').length,1);
});
test('later reviewed link inherits live restriction; unlink and refresh do not silently remove it',t=>{
 const h=setup(t),[a,b,c]=h.db.importBatch(batch([v('one'),v('two'),v('three')])).venues;
 const id=h.exclude(a);const group=h.link(a,b);
 assert.equal(h.db.recommendationEligibility(b).status,'excluded');
 h.link(b,c);assert.equal(h.db.recommendationEligibility(c).status,'excluded');
 h.db.unlinkIdentity(approver,group);
 h.advance(DAY);h.db.importBatch(batch([v('two','museum','2027-01-02T00:00:00Z')]));
 assert.equal(h.db.recommendationEligibility(b).status,'excluded');
 h.reopen({version:1,policies:policies.filter(x=>x.id!=='one')});
 assert.equal(h.db.recommendationEligibility(a).status,'unknown');assert.equal(h.db.recommendationEligibility(b).status,'excluded');
 assert.equal(h.db.listExclusions(approver).active.find(x=>x.id===id).members.length,2);
 h.advance(3*DAY);assert.equal(h.db.recommendationEligibility(b).status,'not_excluded');
});
test('session exclusion does not block venue or different date; stale scope and unauthorized roles denied',t=>{
 const h=setup(t),[a,b]=h.db.importBatch(batch([v('one'),v('two')])).venues;
 const [s1,s2]=h.db.importBatch(batch([],[session(a,'2027-01-02'),session(a,'2027-01-03')])).sessions;
 h.exclude(s1);assert.equal(h.db.recommendationEligibility(a).status,'not_excluded');assert.equal(h.db.recommendationEligibility(s2).status,'not_excluded');
 const p=h.propose(a);h.link(a,b);
 assert.throws(()=>h.db.decideExclusion(approver,p.id,accept),{code:'INDEX_EXCLUSION_STALE'});
 h.db.decideExclusion(approver,p.id,{decision:'reject'});
 for(const role of ['traveler','support','library_approver','library_audit'])assert.throws(()=>h.db.proposeExclusion({id:'u',roles:[role]},{itemId:a,reason:'safety_review',until:'2027-01-05T00:00:00Z'}),{code:'INDEX_REVIEW_FORBIDDEN'});
 assert.throws(()=>h.propose(a,'safety_review','2027-12-01T00:00:00Z'),{code:'INDEX_EXCLUSION_INVALID'});
});
test('audit failure prevents exclusion and leaves pending request',t=>{
 const h=setup(t),a=h.db.importBatch(batch([v('one')])).venues[0],p=h.propose(a),raw=new DatabaseSync(h.path);
 try{
  raw.exec("CREATE TRIGGER fail_exclusion_audit BEFORE INSERT ON public_index_review_audit WHEN NEW.action='exclusion_approved' BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.throws(()=>h.db.decideExclusion(approver,p.id,accept));assert.equal(h.db.recommendationEligibility(a).status,'not_excluded');assert.equal(h.db.listExclusions(approver).requests.length,1);
  raw.exec('DROP TRIGGER fail_exclusion_audit');h.db.decideExclusion(approver,p.id,accept);assert.equal(h.db.recommendationEligibility(a).status,'excluded');
 }finally{raw.close()}
});
