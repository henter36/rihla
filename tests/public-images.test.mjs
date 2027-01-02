import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openFixturePublicIndex as openPublicIndex} from '../server/public-index.mjs';
import {imagePolicyTemplate} from '../server/public-images.mjs';

const now=Date.parse('2027-01-03T12:00:00Z'),DAY=86400000;
const policy={version:1,policies:[{id:'local',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:true}]};
const grant={id:'licensed',host:'photos.example.org',pathPrefix:'/public',licenseLabel:'Synthetic license',permissionBasis:'synthetic explicitly reviewed image rights',approvedUntil:'2027-01-10T00:00:00Z',metadataStorage:true,remoteDisplay:true,binaryStorage:false,reuse:false};
const images={version:1,grants:[grant]};
const editor={id:'image-editor',roles:['image_editor']},approver={id:'image-approver',roles:['image_approver']},auditor={id:'auditor',roles:['library_audit']};
const libraryEditor={id:'library-editor',roles:['library_editor']},libraryApprover={id:'library-approver',roles:['library_approver']};
const dates={startDate:'2027-01-03',endDate:'2027-01-04'};
const batch=(checkedAt='2027-01-03T00:00:00Z')=>({version:1,venues:[{policyId:'local',sourceKey:'museum',destination:'City',name:'Museum',aliases:[],city:'City',country:'ES',sourceUrl:'https://example.org/culture/museum',checkedAt}],sessions:[]});
const accept={decision:'approve',confirmRights:true,confirmIdentity:true};
function setup(t,ip=images){
 const dir=mkdtempSync(join(tmpdir(),'rihla-images-')),path=join(dir,'index.sqlite');let n=now,db=openPublicIndex(path,policy,{clock:()=>n,imagePolicy:ip});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 const itemId=db.importBatch(batch()).venues[0];
 const input=(name='museum',quality=4)=>({itemId,grantId:'licensed',url:'https://photos.example.org/public/'+name+'.jpg',sourceUrl:'https://photos.example.org/public/'+name,attribution:'Synthetic photographer',dossierRef:'dossier-'+randomUUID(),quality,expiresAt:'2027-02-01T00:00:00Z'});
 return {path,itemId,input,get db(){return db},advance:ms=>n+=ms,reopen(p=policy,i=images){db.close();db=openPublicIndex(path,p,{clock:()=>n,imagePolicy:i})},reopenDisabled(){db.close();db=openPublicIndex(path,policy,{clock:()=>n})},
 propose(raw=input()){return db.proposeImage(editor,raw)},approve(id){return db.decideImage(approver,id,accept)}};
}
test('independently approved metadata exposes only permitted remote display with attribution and bounded expiry',t=>{
 const h=setup(t),input=h.input(),p=h.propose(input);
 assert.equal(p.displayable,false);assert.deepEqual(h.db.listDisplayImages(h.itemId),[]);
 assert.throws(()=>h.db.decideImage({...editor,roles:['image_approver']},p.id,accept),{code:'INDEX_SELF_APPROVAL_FORBIDDEN'});
 assert.throws(()=>h.db.decideImage(approver,p.id,{decision:'approve',confirmRights:true}),{code:'IMAGE_INPUT_INVALID'});
 assert.equal(h.approve(p.id).displayable,true);h.reopen();
 const out=h.db.listDisplayImages(h.itemId);assert.equal(out.length,1);assert.equal(out[0].attribution,input.attribution);
 assert.equal(out[0].validUntil,'2027-01-10T00:00:00.000Z');assert.equal(out[0].delivery,'remote_only');
 assert.ok(!JSON.stringify(out).includes(input.dossierRef));assert.ok(!JSON.stringify(h.db.lookup('City',dates)).includes(input.url));
 assert.deepEqual(h.db.listImages(approver)[0].rights,{remoteDisplay:true,binaryStorage:false,reuse:false});
 assert.ok(h.db.reviewHistory(auditor).some(x=>x.action==='image_approved'));
});
test('default deny, separate rights, strict URL and role restrictions',t=>{
 const h=setup(t,imagePolicyTemplate());
 assert.throws(()=>h.propose(),{code:'IMAGE_RIGHTS_UNAVAILABLE'});h.reopenDisabled();
 assert.deepEqual(h.db.listDisplayImages(h.itemId),[]);assert.throws(()=>h.propose(),{code:'IMAGE_POLICY_UNAVAILABLE'});
 h.reopen(policy,{version:1,grants:[{...grant,remoteDisplay:false,binaryStorage:true,reuse:true}]});
 const p=h.propose();assert.equal(h.approve(p.id).displayable,false);assert.deepEqual(h.db.listDisplayImages(h.itemId),[]);
 for(const r of ['traveler','support','library_editor','library_approver'])assert.throws(()=>h.db.listImages({id:'u',roles:[r]}),{code:'IMAGE_FORBIDDEN'});
 for(const url of ['http://photos.example.org/public/x.jpg','https://photos.example.org/public/x.jpg?token=private','https://photos.example.org/public/x.jpg#private','https://photos.example.org/publicity/x.jpg','https://other.example.org/public/x.jpg','https://photos.example.org/public/%2e%2e/private.jpg'])assert.throws(()=>h.propose({...h.input(),url}),{code:'IMAGE_RIGHTS_UNAVAILABLE'});
 assert.throws(()=>h.propose({...h.input(),userId:'private'}),{code:'IMAGE_INPUT_INVALID'});
});
test('duplicates, ranking, exclusion and revocation preserve image review isolation',t=>{
 const h=setup(t),first=h.propose(h.input('first',2)),second=h.propose(h.input('second',5));
 assert.throws(()=>h.propose(h.input('first',5)),{code:'IMAGE_DUPLICATE'});
 h.approve(first.id);h.approve(second.id);assert.deepEqual(h.db.listDisplayImages(h.itemId).map(x=>x.id),[second.id,first.id]);
 const e=h.db.proposeExclusion(libraryEditor,{itemId:h.itemId,reason:'safety_review',until:'2027-01-05T00:00:00Z'});
 h.db.decideExclusion(libraryApprover,e.id,{decision:'approve',confirmScope:true});
 assert.deepEqual(h.db.listDisplayImages(h.itemId),[]);assert.equal(h.db.listImages(approver).length,2);
 h.db.revokeExclusion(libraryApprover,e.id);assert.equal(h.db.listDisplayImages(h.itemId).length,2);
 h.db.revokeImage(approver,second.id);assert.deepEqual(h.db.listDisplayImages(h.itemId).map(x=>x.id),[first.id]);
});
test('license change, expiry, source update and source revocation invalidate image records',t=>{
 const h=setup(t);h.approve(h.propose().id);
 h.reopen(policy,{version:1,grants:[{...grant,reuse:true}]});assert.deepEqual(h.db.listDisplayImages(h.itemId),[]);assert.equal(h.db.listImages(approver).length,0);
 h.reopen();h.approve(h.propose().id);h.advance(DAY);
 const renamed=batch('2027-01-04T00:00:00Z');renamed.venues[0].name='Different Museum';
 h.db.importBatch(renamed);assert.equal(h.db.listImages(approver).length,0);
 h.approve(h.propose().id);h.advance(7*DAY);assert.deepEqual(h.db.listDisplayImages(h.itemId),[]);assert.equal(h.db.listImages(approver).length,0);
 h.reopen(policy,{version:1,grants:[{...grant,approvedUntil:'2027-02-01T00:00:00Z'}]});h.approve(h.propose().id);
 h.reopen({version:1,policies:[]},{version:1,grants:[{...grant,approvedUntil:'2027-02-01T00:00:00Z'}]});assert.deepEqual(h.db.listDisplayImages(h.itemId),[]);assert.equal(h.db.listImages(approver).length,0);
});
test('failed image approval audit leaves pending record and no display',t=>{
 const h=setup(t),p=h.propose(),raw=new DatabaseSync(h.path);
 try{
  raw.exec("CREATE TRIGGER fail_image BEFORE INSERT ON public_index_review_audit WHEN NEW.action='image_approved' BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.throws(()=>h.approve(p.id));assert.equal(h.db.listImages(approver)[0].status,'pending');assert.deepEqual(h.db.listDisplayImages(h.itemId),[]);
  raw.exec('DROP TRIGGER fail_image');assert.equal(h.approve(p.id).displayable,true);
 }finally{raw.close()}
});

test('venue freshness refresh preserves approved image identity and expiry without another approval',t=>{
 const h=setup(t),approved=h.propose(),pending=h.propose(h.input('pending'));
 h.approve(approved.id);
 const before=h.db.listDisplayImages(h.itemId);
 h.advance(DAY);
 const draft=h.db.stageDraft(libraryEditor,batch('2027-01-04T00:00:00Z'));
 h.db.decideDraft(libraryApprover,draft.id,{decision:'approve',reason:'source_verified',acknowledgeMatches:true});
 h.reopen();
 assert.deepEqual(h.db.listDisplayImages(h.itemId),before);
 assert.deepEqual(h.db.listImages(approver).map(row=>row.id),[approved.id]);
 assert.throws(()=>h.approve(pending.id),{code:'IMAGE_UNAVAILABLE'});
 assert.equal(h.db.reviewHistory(auditor).filter(row=>row.action==='image_approved').length,1);
});
test('trusted re-observation refreshes only the date and preserves the exact approved image',t=>{
 const h=setup(t),approved=h.propose();h.approve(approved.id);
 const before=h.db.lookup('City',dates).venues[0],identity=h.db.placeIdentityForObservation(h.itemId);
 const image=h.db.listDisplayImages(h.itemId);
 h.advance(DAY);
 const fresh=batch('2027-01-04T00:00:00Z').venues[0];
 // Normalized spelling is the same observation, not a new display label.
 const result=h.db.ingestTrustedPublicVenueObservations([{...fresh,name:'museum'}]);
 assert.equal(result.refreshed,1);
 assert.equal(result.inserted,0);
 assert.equal(result.unchanged,0);
 h.reopen();
 const after=h.db.lookup('City',dates).venues[0];
 assert.deepEqual(after,{...before,checkedAt:fresh.checkedAt,expiresAt:'2027-02-03T00:00:00.000Z'});
 assert.deepEqual(h.db.placeIdentityForObservation(h.itemId),identity);
 assert.deepEqual(h.db.listDisplayImages(h.itemId),image);
 assert.equal(h.db.reviewHistory(auditor).filter(row=>row.action==='image_approved').length,1);
 for(const checkedAt of ['2027-01-03T00:00:00Z',fresh.checkedAt]){
  const again=h.db.ingestTrustedPublicVenueObservations([{...fresh,checkedAt}]);
  assert.equal(again.unchanged,1);assert.equal(again.refreshed,0);
 }
 assert.equal(h.db.ingestTrustedPublicVenueObservations([{...fresh,name:'Different Museum'}]).reviewRequired,1);
 assert.deepEqual(h.db.lookup('City',dates).venues,[after]);
 assert.deepEqual(h.db.listDisplayImages(h.itemId),image);
});

test('trusted refresh does not discard an approved image when its grant is unavailable to this index instance',t=>{
 const h=setup(t);h.approve(h.propose().id);
 const before=h.db.lookup('City',dates).venues[0],image=h.db.listDisplayImages(h.itemId);
 h.advance(DAY);h.reopenDisabled();
 const result=h.db.ingestTrustedPublicVenueObservations(batch('2027-01-04T00:00:00Z').venues);
 assert.equal(result.reviewRequired,1);
 assert.equal(result.refreshed,0);
 h.reopen();
 assert.deepEqual(h.db.lookup('City',dates).venues,[before]);
 assert.deepEqual(h.db.listDisplayImages(h.itemId),image);
});

test('refresh cannot restore approvals under changed or elapsed image rights',t=>{
 const h=setup(t);
 h.approve(h.propose().id);
 h.reopen(policy,{version:1,grants:[{...grant,reuse:true}]});
 h.advance(DAY);
 h.db.importBatch(batch('2027-01-04T00:00:00Z'));
 h.reopen();
 assert.deepEqual(h.db.listImages(approver),[]);
 h.approve(h.propose().id);
 h.advance(7*DAY);
 h.db.importBatch(batch('2027-01-11T00:00:00Z'));
 assert.deepEqual(h.db.listImages(approver),[]);
});

test('failed image preservation rolls back the venue refresh and original approval',t=>{
 const h=setup(t),approved=h.propose();
 h.approve(approved.id);
 const before=h.db.listDisplayImages(h.itemId);
 h.advance(DAY);
 const raw=new DatabaseSync(h.path);
 try{
  raw.exec("CREATE TRIGGER fail_image_restore BEFORE INSERT ON public_images WHEN NEW.status='approved' BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.throws(()=>h.db.importBatch(batch('2027-01-04T00:00:00Z')));
  assert.deepEqual(h.db.listDisplayImages(h.itemId),before);
  const item=raw.prepare('SELECT checked FROM public_index_items WHERE id=?').get(h.itemId);
  assert.equal(item.checked,Date.parse('2027-01-03T00:00:00Z'));
  raw.exec('DROP TRIGGER fail_image_restore');
  h.db.importBatch(batch('2027-01-04T00:00:00Z'));
  assert.deepEqual(h.db.listDisplayImages(h.itemId),before);
 }finally{raw.close()}
});

function assertRefreshDeferred(h){
 h.advance(DAY);
 const result=h.db.ingestTrustedPublicVenueObservations(batch('2027-01-04T00:00:00Z').venues);
 assert.equal(result.reviewRequired,1);
 assert.equal(result.refreshed,0);
 h.reopen();
 assert.equal(h.db.lookup('City',dates).venues[0].checkedAt,'2027-01-03T00:00:00Z');
}
test('trusted refresh preserves a pending exclusion until independent decision',t=>{
 const h=setup(t);
 const e=h.db.proposeExclusion(libraryEditor,{itemId:h.itemId,reason:'safety_review',until:'2027-01-08T00:00:00Z'});
 assertRefreshDeferred(h);
 h.db.decideExclusion(libraryApprover,e.id,{decision:'approve',confirmScope:true});
 h.reopen();
 assert.deepEqual(h.db.lookup('City',dates).venues,[]);
});
test('trusted refresh preserves a pending image for independent approval',t=>{
 const h=setup(t),p=h.propose();
 assertRefreshDeferred(h);
 assert.equal(h.approve(p.id).displayable,true);
 h.reopen();
 assert.equal(h.db.listDisplayImages(h.itemId)[0].id,p.id);
});
for(const kind of ['venue','session']){
 for(const state of ['pending','approved']){
  test('trusted refresh preserves '+state+' partner match for '+kind,t=>{
   const h=setup(t);
   const itemId=kind==='venue'?h.itemId:h.db.importBatch({version:1,venues:[],sessions:[{
    policyId:'local',sourceKey:'event',destination:'City',name:'Workshop',venueId:h.itemId,date:'2027-01-06',
    zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://example.org/culture/event',checkedAt:'2027-01-03T00:00:00Z'
   }]}).sessions[0];
   const p=h.db.stagePartnerMatch(libraryEditor,{itemId,partnerId:'fixture',productRef:'entry',dossierRef:'dossier-'+randomUUID()});
   const approve=()=>h.db.decidePartnerMatch(libraryApprover,p.id,{decision:'approve',confirmMatch:true});
   if(state==='approved')approve();
   const before=h.db.listPartnerMatches(libraryApprover);
   assertRefreshDeferred(h);
   assert.deepEqual(h.db.listPartnerMatches(libraryApprover),before);
   if(state==='pending')approve();
   h.reopen();
   assert.equal(h.db.approvedPartnerMatches([itemId]).length,1);
  });
 }
}
test('trusted refresh protects a pending evidence assessment',t=>{
 const h=setup(t);
 const e=h.db.submitEvidence({id:'evidence-editor',roles:['evidence_editor']},{itemId:h.itemId,kind:'verified',scope:['identity'],occurredAt:'2027-01-03T00:00:00Z',basis:'official_source_checked',dossierRef:'dossier-'+randomUUID()});
 assertRefreshDeferred(h);
 const approver={id:'evidence-approver',roles:['evidence_approver']};
 assert.equal(h.db.listEvidence(approver)[0].id,e.id);
 h.db.decideEvidence(approver,e.id,{decision:'confirm',confirmDossierReviewed:true});
 h.reopen();
 assert.equal(h.db.listEvidence(approver)[0].status,'confirmed');
});
test('expired partner or image reviews do not block a newer exact observation',t=>{
 const h=setup(t);
 h.db.stagePartnerMatch(libraryEditor,{itemId:h.itemId,partnerId:'fixture',productRef:'entry',dossierRef:'dossier-'+randomUUID()});
 h.propose();
 h.advance(8*DAY);
 const result=h.db.ingestTrustedPublicVenueObservations(batch('2027-01-11T00:00:00Z').venues);
 assert.equal(result.refreshed,1);
 h.reopen();
 assert.equal(h.db.lookup('City',dates).venues[0].checkedAt,'2027-01-11T00:00:00Z');
});
