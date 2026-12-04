import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openFixturePublicIndex as openPublicIndex} from '../server/public-index.mjs';
const now=Date.parse('2027-01-03T12:00:00Z');
const policies=['one','two'].map(id=>({id,host:id+'.example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'private synthetic policy detail',approvedUntil:id==='one'?'2027-01-06T00:00:00Z':'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true}));
const policy={version:1,policies},editor={id:'editor-private',roles:['library_editor']},approver={id:'approver-private',roles:['library_approver']};
const dates={startDate:'2027-01-03',endDate:'2027-01-05'};
const venue=(id,key='museum',name='Museum')=>({policyId:id,sourceKey:key,destination:'City',name,aliases:[],city:'City',country:'ES',sourceUrl:'https://'+id+'.example.org/culture/'+key,checkedAt:'2027-01-03T00:00:00Z'});
const session=(venueId,date)=>({policyId:'two',sourceKey:'event',destination:'City',name:'Workshop',venueId,date,zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://two.example.org/culture/event',checkedAt:'2027-01-03T00:00:00Z'});
const batch=(venues=[],sessions=[])=>({version:1,venues,sessions});
const grant={id:'image',host:'photos.example.org',pathPrefix:'/public',licenseLabel:'Synthetic',permissionBasis:'synthetic only',approvedUntil:'2027-01-10T00:00:00Z',metadataStorage:true,remoteDisplay:true,binaryStorage:false,reuse:false};
function setup(t,imagePolicy){
 const dir=mkdtempSync(join(tmpdir(),'rihla-quality-')),path=join(dir,'index.sqlite');
 const db=openPublicIndex(path,policy,{clock:()=>now,...(imagePolicy?{imagePolicy}:{})});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});return db;
}
test('quality report highlights rights expiry, unverified observations and same-name leads without unsupported trust ratings',t=>{
 const db=setup(t),[a,b,c]=db.importBatch(batch([venue('one'),venue('two'),venue('two','branch','Museum')])).venues;
 const r=db.qualityReport(editor);
 assert.equal(r.totals.observations,3);assert.equal(r.totals.verified,0);
 assert.equal(r.imageCoverage,'unknown_not_configured');assert.equal(r.totals.imageCovered,null);
 assert.equal(r.findings[0].code,'SOURCE_PERMISSION_ENDING');
 assert.equal(r.findings.filter(x=>x.code==='OBSERVATION_EXPIRING').length,1);
 assert.equal(r.findings.filter(x=>x.code==='UNVERIFIED_OBSERVATION').length,3);
 const d=r.findings.find(x=>x.code==='POSSIBLE_IDENTITY_MATCH');assert.equal(d.candidateCount,3);assert.equal(d.identityConfirmed,false);
 assert.deepEqual(new Set([d.itemId,...d.candidateIds]),new Set([a,b,c]));
 assert.equal(r.canApprove,false);assert.equal(r.canPublish,false);assert.equal(r.externalVerificationPerformed,false);
 assert.ok(!JSON.stringify(r).includes('private synthetic policy detail'));assert.ok(!JSON.stringify(r).includes('editor-private'));
 assert.equal(db.lookup('City',dates).venues.length,3);
});
test('confirmed identity reduces duplicate leads; sessions at different dates remain distinct',t=>{
 const db=setup(t),[a,b]=db.importBatch(batch([venue('one'),venue('two')])).venues;
 const p=db.proposeIdentityLink(editor,{leftId:a,rightId:b,basis:'verified_branch_identity'});db.decideIdentityLink(approver,p.id,{decision:'approve',confirmSameEntity:true});
 db.importBatch(batch([],[session(b,'2027-01-03'),session(b,'2027-01-04')]));
 const r=db.qualityReport(approver);assert.equal(r.totals.sessions,2);
 assert.ok(!r.findings.some(x=>x.code==='POSSIBLE_IDENTITY_MATCH'));
});
test('reports only valid image coverage; pending or excluded entries are not promoted',t=>{
 const db=setup(t,{version:1,grants:[grant]}),id=db.importBatch(batch([venue('two')])).venues[0];
 const imageEditor={id:'ie',roles:['image_editor']},imageApprover={id:'ia',roles:['image_approver']};
 const input={itemId:id,grantId:'image',url:'https://photos.example.org/public/museum.jpg',sourceUrl:'https://photos.example.org/public/museum',attribution:'Photographer',dossierRef:'dossier-'+randomUUID(),quality:4,expiresAt:'2027-01-10T00:00:00Z'};
 const p=db.proposeImage(imageEditor,input);
 assert.equal(db.qualityReport(editor).totals.imageCovered,0);
 db.decideImage(imageApprover,p.id,{decision:'approve',confirmRights:true,confirmIdentity:true});
 let r=db.qualityReport(editor);assert.equal(r.totals.imageCovered,1);assert.ok(!r.findings.some(x=>x.code==='NO_DISPLAYABLE_IMAGE'));assert.ok(!JSON.stringify(r).includes(input.url));
 const e=db.proposeExclusion(editor,{itemId:id,reason:'safety_review',until:'2027-01-05T00:00:00Z'});db.decideExclusion(approver,e.id,{decision:'approve',confirmScope:true});
 r=db.qualityReport(editor);assert.equal(r.totals.excluded,1);assert.equal(r.totals.imageCovered,0);assert.ok(!r.findings.some(x=>x.code==='NO_DISPLAYABLE_IMAGE'||x.code==='UNVERIFIED_OBSERVATION'));
});
test('review workflow metrics are aggregate only and role restricted',t=>{
 const db=setup(t),d=db.stageDraft(editor,batch([venue('two')]));
 assert.equal(db.qualityReport(editor).workflow.pendingDrafts,1);
 db.decideDraft(approver,d.id,{decision:'reject',reason:'insufficient_evidence'});
 const r=db.qualityReport(editor);assert.equal(r.workflow.pendingDrafts,0);assert.deepEqual(r.rejectionReasons,[{reason:'insufficient_evidence',count:1}]);
 assert.ok(!JSON.stringify(r).includes(d.id));assert.ok(!JSON.stringify(r).includes('approver-private'));
 for(const role of ['traveler','support','library_audit','evidence_approver','image_approver'])assert.throws(()=>db.qualityReport({id:'u',roles:[role]}),{code:'INDEX_REVIEW_FORBIDDEN'});
});
