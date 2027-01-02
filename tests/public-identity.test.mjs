import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openFixturePublicIndex as openPublicIndex} from '../server/public-index.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),DAY=86400000;
const sources=['one','two','three'].map(id=>({id,host:id+'.example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:id!=='one'}));
const policy={version:1,policies:sources};
const editor={id:'editor',roles:['library_editor']},approver={id:'approver',roles:['library_approver']},audit={id:'audit',roles:['library_audit']};
const dates={startDate:'2027-01-02',endDate:'2027-01-03'};
const v=(id,key='museum',extra={})=>({policyId:id,sourceKey:key,destination:'City',name:'Museum',aliases:[],city:'City',country:'ES',sourceUrl:'https://'+id+'.example.org/culture/'+key,checkedAt:'2027-01-01T00:00:00Z',...extra});
const batch=(venues=[],sessions=[])=>({version:1,venues,sessions});
const session=(id,venueId,date)=>({policyId:id,sourceKey:'event',destination:'City',name:'Workshop',venueId,date,zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://'+id+'.example.org/culture/event',checkedAt:'2027-01-01T00:00:00Z'});
const approve={decision:'approve',confirmSameEntity:true};
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-identity-')),path=join(dir,'index.sqlite');let n=now,db=openPublicIndex(path,policy,{clock:()=>n});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 return {get db(){return db},advance:ms=>n+=ms,reopen(p=policy){db.close();db=openPublicIndex(path,p,{clock:()=>n})},
 propose(leftId,rightId){return db.proposeIdentityLink(editor,{leftId,rightId,basis:'verified_branch_identity'})},
 link(leftId,rightId){const r=this.propose(leftId,rightId);return db.decideIdentityLink(approver,r.id,approve).canonicalId}};
}
test('independent approval creates durable group across sources without merging observations or leaking hint permission',t=>{
 const h=setup(t),[a,b,c]=h.db.importBatch(batch([v('one'),v('two','museum',{name:'Museu'}),v('three','museum',{name:'المتحف'})])).venues;
 const r=h.propose(a,b);
 assert.ok(h.db.lookup('City',dates).venues.every(x=>x.canonicalId===null));
 assert.throws(()=>h.db.decideIdentityLink({...editor,roles:['library_approver']},r.id,approve),{code:'INDEX_SELF_APPROVAL_FORBIDDEN'});
 assert.throws(()=>h.db.decideIdentityLink(approver,r.id,{decision:'approve'}),{code:'INDEX_IDENTITY_LINK_INVALID'});
 const id=h.db.decideIdentityLink(approver,r.id,approve).canonicalId;
 assert.equal(h.link(a,c),id);h.reopen();
 const result=h.db.lookup('City',dates);
 assert.equal(result.venues.length,3);assert.ok(result.venues.every(x=>x.canonicalId===id));
 assert.equal(result.hints.length,1);assert.ok(!result.hints[0].sourceUrl.includes('one.example.org'));
 assert.ok(h.db.reviewHistory(audit).some(x=>x.draftId===id&&x.action==='identity_group_linked'));
 h.db.unlinkIdentity(approver,id);assert.ok(h.db.lookup('City',dates).venues.every(x=>x.canonicalId===null));
});
test('same-source branches and conflicting locality cannot link even through a reviewed group',t=>{
 const h=setup(t),[a,b,c,d]=h.db.importBatch(batch([v('one'),v('two'),v('one','branch-2'),v('three','museum',{city:'Other'})])).venues;
 h.link(a,b);
 assert.throws(()=>h.propose(b,c),{code:'INDEX_IDENTITY_LINK_CONFLICT'});
 assert.throws(()=>h.propose(a,d),{code:'INDEX_IDENTITY_LINK_CONFLICT'});
 assert.throws(()=>h.db.proposeIdentityLink({id:'staff',roles:['support']},{leftId:a,rightId:b,basis:'verified_branch_identity'}),{code:'INDEX_REVIEW_FORBIDDEN'});
});
test('session identity requires same date, time and reviewed venue identity; unlink cascades review invalidation',t=>{
 const h=setup(t),[a,b]=h.db.importBatch(batch([v('one'),v('two')])).venues;
 const [s1,s2,s3]=h.db.importBatch(batch([],[session('one',a,'2027-01-02'),session('two',b,'2027-01-02'),session('two',b,'2027-01-03')])).sessions;
 assert.throws(()=>h.propose(s1,s2),{code:'INDEX_IDENTITY_LINK_CONFLICT'});
 const venueGroup=h.link(a,b);
 assert.throws(()=>h.propose(s1,s3),{code:'INDEX_IDENTITY_LINK_CONFLICT'});
 const sessionGroup=h.link(s1,s2);
 assert.equal(h.db.lookup('City',dates).sessions.filter(x=>x.canonicalId===sessionGroup).length,2);
 h.db.unlinkIdentity(approver,venueGroup);
 assert.ok(h.db.lookup('City',dates).sessions.every(x=>x.canonicalId===null));
});
test('changed observations and group membership invalidate old approval requests; removed rights purge links',t=>{
 const h=setup(t),[a,b,c]=h.db.importBatch(batch([v('one'),v('two'),v('three')])).venues;
 const old=h.propose(a,b);h.link(a,c);
 assert.equal(h.db.listIdentityLinks(approver)[0].status,'stale');
 assert.throws(()=>h.db.decideIdentityLink(approver,old.id,approve),{code:'INDEX_IDENTITY_LINK_STALE'});
 h.db.decideIdentityLink(approver,old.id,{decision:'reject'});
 h.advance(DAY);h.db.importBatch(batch([v('three','museum',{checkedAt:'2027-01-02T00:00:00Z'})]));
 assert.ok(h.db.lookup('City',dates).venues.every(x=>x.canonicalId===null));
 h.link(a,b);
 h.reopen({version:1,policies:sources.filter(x=>x.id!=='two')});
 const q=h.db.lookup('City',dates);assert.equal(q.venues.length,2);assert.ok(q.venues.every(x=>x.canonicalId===null));
});

test('trusted exact refresh does not stale a pending cross-source identity review',t=>{
 const h=setup(t),[a,b]=h.db.importBatch(batch([v('one'),v('two')])).venues;
 const p=h.propose(a,b);
 h.advance(DAY);
 const r=h.db.ingestTrustedPublicVenueObservations([{...v('one'),checkedAt:'2027-01-02T00:00:00Z'}]);
 assert.equal(r.reviewRequired,1);assert.equal(r.refreshed,0);
 h.reopen();
 assert.equal(h.db.listIdentityLinks(approver)[0].status,'pending');
 assert.ok(h.db.decideIdentityLink(approver,p.id,approve).canonicalId);
});
