import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openFixturePublicIndex as openPublicIndex} from '../server/public-index.mjs';
const now=Date.parse('2027-01-03T12:00:00Z');
const policy={version:1,policies:['one','two'].map(id=>({id,host:id+'.example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:true}))};
const editor={id:'editor',roles:['library_editor']},approver={id:'approver',roles:['library_approver']},auditor={id:'auditor',roles:['library_audit']};
const accept={decision:'approve',reason:'source_verified'};
const v=(id='one',extra={})=>({policyId:id,sourceKey:'museum',destination:'City',name:'Museum',aliases:[],city:'City',country:'ES',sourceUrl:'https://'+id+'.example.org/culture/museum',checkedAt:'2027-01-03T00:00:00Z',...extra});
const batch=(venues=[],sessions=[])=>({version:1,venues,sessions});
const session=(policyId,venueId,extra={})=>({policyId,sourceKey:'workshop',destination:'City',name:'Workshop',venueId,date:'2027-01-04',zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://'+policyId+'.example.org/culture/workshop',checkedAt:'2027-01-03T00:00:00Z',...extra});
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-conflicts-')),db=openPublicIndex(join(dir,'index.sqlite'),policy,{clock:()=>now});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});return db;
}
test('same timestamp contradictions block approval; changed fields need explicit snapshot-bound review',t=>{
 const db=setup(t),id=db.importBatch(batch([v()])).venues[0];
 const bad=db.stageDraft(editor,batch([v('one',{name:'Another place'})]));
 assert.equal(bad.conflicts.blocking,true);assert.equal(bad.conflicts.findings[0].code,'SAME_TIME_CONTRADICTION');
 assert.throws(()=>db.decideDraft(approver,bad.id,{...accept,conflictReviewToken:bad.conflicts.reviewToken}),{code:'INDEX_SOURCE_CONFLICT_REVIEW_REQUIRED'});
 db.decideDraft(approver,bad.id,{decision:'reject',reason:'identity_uncertain'});
 const update=db.stageDraft(editor,batch([v('one',{name:'Renamed museum',checkedAt:'2027-01-03T10:00:00Z'})]));
 assert.equal(update.conflicts.findings[0].code,'SOURCE_FIELDS_CHANGED');assert.equal(update.conflicts.blocking,false);
 assert.throws(()=>db.decideDraft(approver,update.id,accept),{code:'INDEX_CONFLICT_REVIEW_REQUIRED'});
 db.importBatch(batch([v('one',{checkedAt:'2027-01-03T05:00:00Z'})]));
 const live=db.listDrafts(approver)[0].conflicts;assert.notEqual(live.reviewToken,update.conflicts.reviewToken);
 assert.throws(()=>db.decideDraft(approver,update.id,{...accept,conflictReviewToken:update.conflicts.reviewToken}),{code:'INDEX_CONFLICT_REVIEW_REQUIRED'});
 assert.equal(db.decideDraft(approver,update.id,{...accept,conflictReviewToken:live.reviewToken}).published,true);
 assert.equal(db.listCatalog(editor).items.find(r=>r.id===id).name,'Renamed museum');
 assert.ok(db.reviewHistory(auditor).some(r=>r.action==='conflict_review_acknowledged'));
});
test('same-name overlapping windows require review but stay distinct; non-overlapping and other dates remain independent',t=>{
 const db=setup(t),[a,b]=db.importBatch(batch([v(),v('two')])).venues;
 const link=db.proposeIdentityLink(editor,{leftId:a,rightId:b,basis:'verified_branch_identity'});db.decideIdentityLink(approver,link.id,{decision:'approve',confirmSameEntity:true});
 db.importBatch(batch([],[session('one',a)]));
 const overlap=db.stageDraft(editor,batch([],[session('two',b,{start:'10:30',end:'11:30'})]));
 assert.equal(overlap.conflicts.total,1);assert.equal(overlap.conflicts.findings[0].code,'SESSION_TIMING_REVIEW');assert.equal(overlap.conflicts.findings[0].identityConfirmed,false);
 assert.throws(()=>db.decideDraft(approver,overlap.id,accept),{code:'INDEX_CONFLICT_REVIEW_REQUIRED'});
 db.decideDraft(approver,overlap.id,{...accept,conflictReviewToken:overlap.conflicts.reviewToken});
 const separate=db.stageDraft(editor,batch([],[session('two',b,{start:'12:00',end:'13:00'})]));assert.equal(separate.conflicts.total,0);
 db.decideDraft(approver,separate.id,accept);
 const next=db.stageDraft(editor,batch([],[session('two',b,{date:'2027-01-05'})]));assert.equal(next.conflicts.total,0);db.decideDraft(approver,next.id,accept);
 const report=db.qualityReport(editor);assert.equal(report.totals.sessions,4);
 assert.equal(report.findings.filter(r=>r.code==='SESSION_TIMING_REVIEW').length,1);
 assert.ok(db.listCatalog(editor,{kind:'session'}).items.every(x=>x.canonicalId===null));
});
test('location conflict blocks even newer observation; translated names across independent source identities do not imply contradiction',t=>{
 const db=setup(t);db.importBatch(batch([v()]));
 const bad=db.stageDraft(editor,batch([v('one',{city:'Other city',checkedAt:'2027-01-03T10:00:00Z'})]));
 assert.equal(bad.conflicts.blocking,true);
 assert.throws(()=>db.decideDraft(approver,bad.id,{...accept,conflictReviewToken:bad.conflicts.reviewToken}),{code:'INDEX_SOURCE_CONFLICT_REVIEW_REQUIRED'});
 const translated=db.stageDraft(editor,batch([v('two',{name:'Museu'})]));assert.equal(translated.conflicts.total,0);
 db.decideDraft(approver,translated.id,accept);assert.equal(db.listCatalog(editor).total,2);
});
