import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openFixturePublicIndex as openPublicIndex} from '../server/public-index.mjs';
const DAY=86400000,now=Date.parse('2027-01-03T12:00:00Z');
const policy={version:1,policies:[{id:'local',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic rights only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:true}]};
const editor={id:'editor',roles:['library_editor']},approver={id:'approver',roles:['library_approver']},audit={id:'auditor',roles:['library_audit']};
const v=(sourceKey='museum',checkedAt='2027-01-03T00:00:00Z')=>({policyId:'local',sourceKey,destination:'City',name:'Museum',aliases:[],city:'City',country:'ES',sourceUrl:'https://example.org/culture/'+sourceKey,checkedAt});
const batch=(venues=[],sessions=[])=>({version:1,venues,sessions});
const dates={startDate:'2027-01-02',endDate:'2027-01-04'};
const accept={decision:'approve',confirmEvidence:true};
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-badge-')),path=join(dir,'index.sqlite');let n=now,registry=new Map();
 const lookupBadgeEvidence=ref=>registry.get(ref);let db=openPublicIndex(path,policy,{clock:()=>n,lookupBadgeEvidence});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 const evidence=(ref,itemId,kind,scope,occurredAt='2027-01-03T00:00:00Z')=>registry.set(ref,{itemId,kind,scope,occurredAt,status:'confirmed'});
 return {get db(){return db},registry,evidence,advance:ms=>n+=ms,reopen(p=policy,withRegistry=true){db.close();db=openPublicIndex(path,p,{clock:()=>n,...(withRegistry?{lookupBadgeEvidence}:{})})},
  propose(itemId,kind,evidenceRef,reason){return db.proposeBadge(editor,{itemId,kind,evidenceRef,reason})},
  badge(itemId,kind,evidenceRef,reason){const p=this.propose(itemId,kind,evidenceRef,reason);db.decideBadge(approver,p.id,accept);return p.id}};
}
test('verified, visit and editorial choice require distinct evidence and independent approval',t=>{
 const h=setup(t),id=h.db.importBatch(batch([v()])).venues[0];
 h.evidence('source_doc',id,'verified',['identity','location']);
 h.evidence('visit_doc',id,'team_visited',['completed_visit']);
 h.evidence('editorial_doc',id,'editorial_choice',['quality']);
 assert.throws(()=>h.propose(id,'team_visited','source_doc','documented_team_visit'),{code:'INDEX_BADGE_EVIDENCE_INVALID'});
 assert.throws(()=>h.propose(id,'editorial_choice','editorial_doc','quality'),{code:'INDEX_BADGE_VERIFICATION_REQUIRED'});
 const p=h.propose(id,'verified','source_doc','source_checked');
 assert.equal(h.db.lookup('City',dates).venues[0].badges.length,0);
 assert.throws(()=>h.db.decideBadge({...editor,roles:['library_approver']},p.id,accept),{code:'INDEX_SELF_APPROVAL_FORBIDDEN'});
 assert.throws(()=>h.db.decideBadge(approver,p.id,{decision:'approve'}),{code:'INDEX_BADGE_INPUT_INVALID'});
 h.db.decideBadge(approver,p.id,accept);
 h.badge(id,'team_visited','visit_doc','documented_team_visit');
 h.badge(id,'editorial_choice','editorial_doc','quality');
 h.reopen();
 const q=h.db.lookup('City',dates),badges=q.venues[0].badges;
 assert.equal(badges.length,3);assert.deepEqual(badges.map(b=>b.kind),['editorial_choice','team_visited','verified']);
 assert.ok(badges.every(b=>b.evidenceDate==='2027-01-03'));
 assert.ok(!JSON.stringify(q).includes('visit_doc'));assert.ok(!JSON.stringify(q).includes('editorial_doc'));assert.ok(!JSON.stringify(q.hints).includes('badges'));
 assert.equal(h.db.reviewHistory(audit).filter(e=>e.action==='badge_approved').length,3);
});
test('no trusted evidence or wrong scope cannot confer a badge; role isolation',t=>{
 const h=setup(t),id=h.db.importBatch(batch([v()])).venues[0];
 for(const role of ['traveler','support','library_approver','library_audit'])assert.throws(()=>h.db.proposeBadge({id:'u',roles:[role]},{itemId:id,kind:'verified',evidenceRef:'source',reason:'source_checked'}),{code:'INDEX_REVIEW_FORBIDDEN'});
 h.evidence('source',id,'verified',['location']);assert.throws(()=>h.propose(id,'verified','source','source_checked'),{code:'INDEX_BADGE_EVIDENCE_INVALID'});
 h.evidence('booking',id,'team_visited',['booking_confirmed']);assert.throws(()=>h.propose(id,'team_visited','booking','documented_team_visit'),{code:'INDEX_BADGE_EVIDENCE_INVALID'});
 h.evidence('source',id,'verified',['identity']);h.reopen(policy,false);
 assert.throws(()=>h.propose(id,'verified','source','source_checked'),{code:'INDEX_BADGE_EVIDENCE_UNAVAILABLE'});
});
test('badges remain scoped to exact source observation; evidence revocation and source update hide badges',t=>{
 const h=setup(t),[id,branch]=h.db.importBatch(batch([v(),v('branch2')])).venues;
 h.evidence('source',id,'verified',['identity']);h.evidence('editorial',id,'editorial_choice',['quality']);
 const verified=h.badge(id,'verified','source','source_checked');
 h.badge(id,'editorial_choice','editorial','quality');
 assert.equal(h.db.lookup('City',dates).venues.find(x=>x.id===branch).badges.length,0);
 h.registry.delete('source');assert.equal(h.db.lookup('City',dates).venues.find(x=>x.id===id).badges.length,0);
 h.evidence('source',id,'verified',['identity']);h.db.revokeBadge(approver,verified);
 assert.equal(h.db.lookup('City',dates).venues.find(x=>x.id===id).badges.length,0);
 h.badge(id,'verified','source','source_checked');
 h.advance(DAY);h.db.importBatch(batch([v('museum','2027-01-04T00:00:00Z')]));
 assert.equal(h.db.lookup('City',dates).venues.find(x=>x.id===id).badges.length,0);
});
test('trusted newer observation leaves snapshot-bound approval and its original validity intact',t=>{
 const h=setup(t),id=h.db.importBatch(batch([v()])).venues[0];
 h.evidence('source',id,'verified',['identity']);
 h.badge(id,'verified','source','source_checked');
 const before=h.db.lookup('City',dates).venues[0];
 h.advance(DAY);
 const result=h.db.ingestTrustedPublicVenueObservations([v('museum','2027-01-04T00:00:00Z')]);
 assert.equal(result.reviewRequired,1);assert.equal(result.refreshed,0);
 assert.deepEqual(h.db.lookup('City',dates).venues,[before]);
});

test('session visit requires completed session on its exact local date; no inheritance and expiry',t=>{
 const h=setup(t),venueId=h.db.importBatch(batch([v()])).venues[0];
 const session=date=>({policyId:'local',sourceKey:'event',destination:'City',name:'Workshop',venueId,date,zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://example.org/culture/event',checkedAt:'2027-01-03T00:00:00Z'});
 const [a,b]=h.db.importBatch(batch([],[session('2027-01-03'),session('2027-01-04')])).sessions;
 h.evidence('early',a,'team_visited',['completed_visit'],'2027-01-03T09:00:00Z');
 assert.throws(()=>h.propose(a,'team_visited','early','documented_team_visit'),{code:'INDEX_BADGE_EVIDENCE_INVALID'});
 h.evidence('visited',a,'team_visited',['completed_visit'],'2027-01-03T10:30:00Z');h.badge(a,'team_visited','visited','documented_team_visit');
 assert.throws(()=>h.propose(b,'team_visited','visited','documented_team_visit'),{code:'INDEX_BADGE_EVIDENCE_INVALID'});
 assert.equal(h.db.lookup('City',dates).sessions.find(x=>x.id===b).badges.length,0);
 h.advance(7*DAY);assert.equal(h.db.lookup('City',dates).sessions.length,0);
});
test('changed evidence cannot be approved on the original proposal; removed source purges badges',t=>{
 const h=setup(t),id=h.db.importBatch(batch([v()])).venues[0];
 h.evidence('source',id,'verified',['identity']);const p=h.propose(id,'verified','source','source_checked');
 h.evidence('source',id,'verified',['identity','location']);
 assert.throws(()=>h.db.decideBadge(approver,p.id,accept),{code:'INDEX_BADGE_EVIDENCE_STALE'});
 h.db.decideBadge(approver,p.id,{decision:'reject'});
 h.badge(id,'verified','source','source_checked');
 h.reopen({version:1,policies:[]});assert.equal(h.db.lookup('City',dates).venues.length,0);assert.equal(h.db.listBadges(approver).length,0);
});

test('trusted newer observation does not delete a pending badge review',t=>{
 const h=setup(t),id=h.db.importBatch(batch([v()])).venues[0];
 h.evidence('source',id,'verified',['identity']);
 const p=h.propose(id,'verified','source','source_checked');
 h.advance(DAY);
 const r=h.db.ingestTrustedPublicVenueObservations([v('museum','2027-01-04T00:00:00Z')]);
 assert.equal(r.reviewRequired,1);assert.equal(r.refreshed,0);
 h.reopen();
 h.db.decideBadge(approver,p.id,accept);
 assert.equal(h.db.lookup('City',dates).venues[0].badges.length,1);
});
