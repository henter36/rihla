import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openFixturePublicIndex as openPublicIndex} from '../server/public-index.mjs';
const now=Date.parse('2027-01-03T12:00:00Z'),DAY=86400000;
const policy={version:1,policies:[{id:'local',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:true}]};
const evidenceEditor={id:'e-editor',roles:['evidence_editor']},evidenceApprover={id:'e-reviewer',roles:['evidence_approver']},editor={id:'editor',roles:['library_editor']},approver={id:'approver',roles:['library_approver']},auditor={id:'auditor',roles:['library_audit']};
const dates={startDate:'2027-01-03',endDate:'2027-01-04'};
const batch=(checkedAt='2027-01-03T00:00:00Z')=>({version:1,venues:[{policyId:'local',sourceKey:'museum',destination:'City',name:'Museum',aliases:[],city:'City',country:'ES',sourceUrl:'https://example.org/culture/museum',checkedAt}],sessions:[]});
const decision={decision:'confirm',confirmDossierReviewed:true};
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-evidence-')),path=join(dir,'index.sqlite');let n=now,db=openPublicIndex(path,policy,{clock:()=>n});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 const itemId=db.importBatch(batch()).venues[0];
 const input=()=>({itemId,kind:'verified',scope:['identity','location'],occurredAt:'2027-01-03T00:00:00Z',basis:'official_source_checked',dossierRef:'dossier-'+randomUUID()});
 return {path,itemId,input,get db(){return db},advance:ms=>n+=ms,reopen(p=policy){db.close();db=openPublicIndex(path,p,{clock:()=>n})},
 submit(raw=input()){return db.submitEvidence(evidenceEditor,raw)},
 confirm(id){return db.decideEvidence(evidenceApprover,id,decision)},
 badge(id){return db.proposeBadge(editor,{itemId,kind:'verified',evidenceRef:id,reason:'source_checked'})}
 };
}
test('durable reviewed attestation is required before separate badge approval',t=>{
 const h=setup(t),input=h.input(),e=h.submit(input);
 assert.equal(e.usableForBadge,false);
 assert.throws(()=>h.badge(e.id),{code:'INDEX_BADGE_EVIDENCE_INVALID'});
 assert.throws(()=>h.db.decideEvidence({...evidenceEditor,roles:['evidence_approver']},e.id,decision),{code:'INDEX_SELF_APPROVAL_FORBIDDEN'});
 assert.throws(()=>h.db.decideEvidence(evidenceApprover,e.id,{decision:'confirm'}),{code:'INDEX_EVIDENCE_INPUT_INVALID'});
 assert.equal(h.confirm(e.id).usableForBadge,true);h.reopen();
 const b=h.badge(e.id);
 assert.equal(h.db.lookup('City',dates).venues[0].badges.length,0);
 h.db.decideBadge(approver,b.id,{decision:'approve',confirmEvidence:true});
 const out=h.db.lookup('City',dates);assert.equal(out.venues[0].badges.length,1);
 assert.ok(!JSON.stringify(out).includes(input.dossierRef));assert.ok(!JSON.stringify(out).includes(e.id));
 h.db.revokeEvidence(evidenceApprover,e.id);
 assert.equal(h.db.lookup('City',dates).venues[0].badges.length,0);
 assert.equal(h.db.listBadges(approver).length,0);
 assert.ok(h.db.reviewHistory(auditor).some(x=>x.action==='evidence_revoked'));
});
test('evidence roles and strict inputs reject private fields, booking proof and invented reference formats',t=>{
 const h=setup(t);
 for(const p of [editor,approver,auditor,{id:'support',roles:['support']},{id:'traveler',roles:['traveler']}])assert.throws(()=>h.db.submitEvidence(p,h.input()),{code:'INDEX_EVIDENCE_FORBIDDEN'});
 assert.throws(()=>h.db.listEvidence(editor),{code:'INDEX_EVIDENCE_FORBIDDEN'});
 assert.throws(()=>h.submit({...h.input(),userId:'private'}),{code:'INDEX_EVIDENCE_INPUT_INVALID'});
 assert.throws(()=>h.submit({...h.input(),dossierRef:'https://example.org/private'}),{code:'INDEX_EVIDENCE_INPUT_INVALID'});
 assert.throws(()=>h.submit({...h.input(),kind:'team_visited',basis:'booking_confirmed',scope:['completed_visit']}),{code:'INDEX_EVIDENCE_INPUT_INVALID'});
 const input=h.input();h.submit(input);assert.throws(()=>h.submit(input),{code:'INDEX_EVIDENCE_DUPLICATE'});
});
test('source refresh and removal invalidate evidence and linked badges',t=>{
 const h=setup(t),e=h.submit();h.confirm(e.id);const b=h.badge(e.id);h.db.decideBadge(approver,b.id,{decision:'approve',confirmEvidence:true});
 h.advance(DAY);h.db.importBatch(batch('2027-01-04T00:00:00Z'));assert.equal(h.db.listEvidence(evidenceApprover).length,0);assert.equal(h.db.lookup('City',dates).venues[0].badges.length,0);
 const e2=h.submit();h.confirm(e2.id);h.reopen({version:1,policies:[]});
 assert.equal(h.db.listEvidence(evidenceApprover).length,0);assert.equal(h.db.lookup('City',dates).venues.length,0);
});
test('audit failure rolls back attestation confirmation',t=>{
 const h=setup(t),e=h.submit(),raw=new DatabaseSync(h.path);
 try{
  raw.exec("CREATE TRIGGER fail_evidence BEFORE INSERT ON public_index_review_audit WHEN NEW.action='evidence_confirmed' BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.throws(()=>h.confirm(e.id));assert.equal(h.db.listEvidence(evidenceApprover)[0].status,'pending');assert.throws(()=>h.badge(e.id),{code:'INDEX_BADGE_EVIDENCE_INVALID'});
  raw.exec('DROP TRIGGER fail_evidence');assert.equal(h.confirm(e.id).usableForBadge,true);
 }finally{raw.close()}
});
