import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openFixturePublicIndex as openPublicIndex} from '../server/public-index.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),DAY=86400000;
const policy={version:1,policies:[{id:'local',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic test only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true}]};
const v={policyId:'local',sourceKey:'v1',destination:'City',name:'Museu',aliases:['Museum','المتحف'],city:'City',country:'ES',sourceUrl:'https://example.org/culture/museum',checkedAt:'2027-01-01T00:00:00Z'};
const batch=(venues=[],sessions=[])=>({version:1,venues,sessions});
const dates={startDate:'2027-01-02',endDate:'2027-01-03'};
const editor={id:'editor',roles:['library_editor']},approver={id:'reviewer',roles:['library_approver']},auditor={id:'audit',roles:['library_audit']};
const accept={decision:'approve',reason:'source_verified'};
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-index-review-')),path=join(dir,'index.sqlite');let n=now;
 let db=openPublicIndex(path,policy,{clock:()=>n});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 return {path,get db(){return db},advance:ms=>n+=ms,reopen(p=policy){db.close();db=openPublicIndex(path,p,{clock:()=>n})}};
}
test('drafts persist but are excluded from lookup until separate authorized approval',t=>{
 const h=setup(t),d=h.db.stageDraft(editor,batch([v]));
 assert.equal(d.published,false);assert.equal(h.db.lookup('City',dates).venues.length,0);assert.equal(h.db.lookup('City',dates).hints.length,0);
 h.reopen();assert.equal(h.db.listDrafts(editor)[0].id,d.id);
 assert.deepEqual(h.db.listDrafts({id:'another',roles:['library_editor']}),[]);
 assert.throws(()=>h.db.decideDraft(editor,d.id,accept),{code:'INDEX_REVIEW_FORBIDDEN'});
 assert.throws(()=>h.db.decideDraft({id:editor.id,roles:['library_approver']},d.id,accept),{code:'INDEX_SELF_APPROVAL_FORBIDDEN'});
 for(const role of ['traveler','support','support_dispatch','library']){
  assert.throws(()=>h.db.stageDraft({id:'u',roles:[role]},batch([v])),{code:'INDEX_REVIEW_FORBIDDEN'});
  assert.throws(()=>h.db.listDrafts({id:'u',roles:[role]}),{code:'INDEX_REVIEW_FORBIDDEN'});
 }
 const done=h.db.decideDraft(approver,d.id,accept);
 assert.equal(done.published,true);assert.equal(h.db.lookup('City',dates).venues[0].id,done.itemId);
 assert.equal(h.db.lookup('City',dates).externalDiscoveryRequired,true);
 assert.deepEqual(h.db.listDrafts(approver),[]);
 assert.throws(()=>h.db.decideDraft(approver,d.id,accept),{code:'INDEX_DRAFT_UNAVAILABLE'});
 assert.deepEqual(h.db.reviewHistory(auditor).map(x=>x.action),['approved','staged']);
 assert.throws(()=>h.db.reviewHistory(editor),{code:'INDEX_REVIEW_FORBIDDEN'});
});
test('possible matches require explicit review; branches are not automatically merged',t=>{
 const h=setup(t);h.db.importBatch(batch([v]));
 const d=h.db.stageDraft(editor,batch([{...v,sourceKey:'v2'}]));
 assert.equal(d.matches[0].match,'possible_match_requires_review');
 assert.throws(()=>h.db.decideDraft(approver,d.id,accept),{code:'INDEX_MATCH_REVIEW_REQUIRED'});
 h.db.decideDraft(approver,d.id,{...accept,acknowledgeMatches:true});
 assert.equal(h.db.lookup('City',dates).venues.length,2);
 const duplicate=h.db.stageDraft(editor,batch([{...v,sourceKey:'v3'}]));
 h.db.decideDraft(approver,duplicate.id,{decision:'reject',reason:'duplicate'});
 assert.equal(h.db.lookup('City',dates).venues.length,2);
});
test('rights and expiry apply to drafts; no personal data or price allowed',t=>{
 const h=setup(t);
 assert.throws(()=>h.db.stageDraft(editor,batch([{...v,preferences:'private'}])),{code:'INDEX_VENUE_INVALID'});
 assert.throws(()=>h.db.stageDraft(editor,batch([{...v,sourceUrl:v.sourceUrl+'?token=secret'}])),{code:'INDEX_STORAGE_NOT_AUTHORIZED'});
 const d=h.db.stageDraft(editor,batch([v]));h.advance(7*DAY);
 assert.deepEqual(h.db.listDrafts(approver),[]);
 assert.throws(()=>h.db.decideDraft(approver,d.id,accept),{code:'INDEX_DRAFT_UNAVAILABLE'});
 const d2=h.db.stageDraft(editor,batch([v]));h.reopen({version:1,policies:[]});
 assert.deepEqual(h.db.listDrafts(approver),[]);h.reopen();
 assert.throws(()=>h.db.decideDraft(approver,d2.id,accept),{code:'INDEX_DRAFT_UNAVAILABLE'});
});
test('sessions require an approved parent and preserve separate dates',t=>{
 const h=setup(t);const d=h.db.stageDraft(editor,batch([v]));const id=h.db.decideDraft(approver,d.id,accept).itemId;
 const session=date=>({policyId:'local',sourceKey:'event',destination:'City',name:'Workshop',venueId:id,date,zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://example.org/culture/event',checkedAt:v.checkedAt});
 const a=h.db.stageDraft(editor,batch([],[session('2027-01-02')])),b=h.db.stageDraft(editor,batch([],[session('2027-01-03')]));
 assert.equal(h.db.lookup('City',dates).sessions.length,0);
 h.db.decideDraft(approver,a.id,accept);h.db.decideDraft(approver,b.id,accept);
 const result=h.db.lookup('City',dates);assert.equal(result.sessions.length,2);assert.ok(result.sessions.every(s=>s.availability===null&&s.price===null&&!s.scheduleConfirmed));
});
test('audit failure rolls back publication and preserves draft',t=>{
 const h=setup(t),d=h.db.stageDraft(editor,batch([v])),raw=new DatabaseSync(h.path);
 try{
  raw.exec("CREATE TRIGGER fail_review BEFORE INSERT ON public_index_review_audit WHEN NEW.action='approved' BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.throws(()=>h.db.decideDraft(approver,d.id,accept));
  assert.equal(h.db.lookup('City',dates).venues.length,0);assert.equal(h.db.listDrafts(approver)[0].id,d.id);
  raw.exec('DROP TRIGGER fail_review');
  assert.equal(h.db.decideDraft(approver,d.id,accept).published,true);
 }finally{raw.close()}
});
