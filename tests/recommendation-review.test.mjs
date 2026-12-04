import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openPublicIndex} from '../server/public-index.mjs';
import {openRecommendationLedger} from '../server/recommendation-ledger.mjs';
import {createRecommendationReview} from '../server/recommendation-review.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),DAY=86400000;
const source={id:'local',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic storage permission',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true};
const policy={version:1,policies:[source]};
const grant={id:'licensed',mode:'identity',indexPolicyId:'local',permissionBasis:'synthetic ledger and handoff rights',approvedUntil:source.approvedUntil,retentionDays:7,allowDraftHandoff:true};
const ledgerPolicy={version:1,engineVersions:['fixture_v1'],grants:[grant]};
const editor={id:'editor',roles:['library_editor']},approver={id:'approver',roles:['library_approver']},auditor={id:'auditor',roles:['library_audit']};
const dates={startDate:'2027-01-02',endDate:'2027-01-03'};
const accept={decision:'approve',reason:'source_verified'};
const batch=(checkedAt='2027-01-01T00:00:00Z')=>({version:1,venues:[{policyId:'local',sourceKey:'museum',destination:'City',name:'Public museum',aliases:[],city:'City',country:'ES',sourceUrl:'https://example.org/culture/museum',checkedAt}],sessions:[]});
function setup(t,lp=ledgerPolicy,ip=policy){
 const dir=mkdtempSync(join(tmpdir(),'rihla-handoff-'));let n=now;
 const ledger=openRecommendationLedger(join(dir,'ledger.sqlite'),lp,policy,{clock:()=>n});
 const index=openPublicIndex(join(dir,'index.sqlite'),ip,{clock:()=>n});
 t.after(()=>{ledger.close();index.close();rmSync(dir,{recursive:true,force:true})});
 return {ledger,index,review:createRecommendationReview({ledger,index}),advance:ms=>n+=ms,record(raw=batch()){
  ledger.recordDelivered({eventId:randomUUID(),grantId:'licensed',surface:'discovery',engineVersion:'fixture_v1',observation:raw});
  return ledger.reviewQueue(editor).items[0].observation.id;
 }};
}
test('handoff stages one draft, no publication until independent decision; repeated handoff is idempotent',t=>{
 const h=setup(t),id=h.record();
 const draft=h.review.stage(editor,id);assert.equal(draft.status,'pending');assert.equal(draft.intent,'new_item');
 assert.equal(h.index.lookup('City',dates).venues.length,0);
 assert.equal(h.review.stage(editor,id).status,'already_pending');
 assert.equal(h.index.listDrafts(approver).length,1);
 assert.equal(h.index.reviewHistory(auditor)[0].reason,'recommendation_review_pending');
 assert.throws(()=>h.index.decideDraft({...editor,roles:['library_approver']},draft.id,accept),{code:'INDEX_SELF_APPROVAL_FORBIDDEN'});
 h.index.decideDraft(approver,draft.id,accept);
 assert.equal(h.index.lookup('City',dates).venues.length,1);
 assert.equal(h.review.stage(editor,id).status,'already_indexed');
});
test('handoff permission is explicit and destination independently validates storage rights',t=>{
 const h=setup(t,{...ledgerPolicy,grants:[{...grant,allowDraftHandoff:false}]});
 const id=h.record();assert.throws(()=>h.review.stage(editor,id),{code:'RECOMMENDATION_HANDOFF_UNAVAILABLE'});
 const denied=setup(t,ledgerPolicy,{version:1,policies:[]});
 assert.throws(()=>denied.review.stage(editor,denied.record()),{code:'INDEX_STORAGE_NOT_AUTHORIZED'});
 assert.equal(denied.index.listDrafts(approver).length,0);
});
test('handoff rejects unsupported roles, fabricated identity, and expired ledger rows',t=>{
 const h=setup(t),id=h.record();
 for(const role of ['traveler','support','library_approver','library_audit'])assert.throws(()=>h.review.stage({id:'u',roles:[role]},id),{code:'RECOMMENDATION_FORBIDDEN'});
 assert.throws(()=>h.review.stage(editor,'venue:'+'a'.repeat(64)),{code:'RECOMMENDATION_HANDOFF_UNAVAILABLE'});
 h.advance(7*DAY);assert.throws(()=>h.review.stage(editor,id),{code:'RECOMMENDATION_HANDOFF_UNAVAILABLE'});
 assert.equal(h.index.listDrafts(editor).length,0);
});
test('newer evidence stages an update without replacing the approved observation early',t=>{
 const h=setup(t),id=h.record(),first=h.review.stage(editor,id);
 h.index.decideDraft(approver,first.id,accept);
 h.advance(DAY);h.record(batch('2027-01-02T00:00:00Z'));
 const update=h.review.stage(editor,id);assert.equal(update.intent,'update_existing');
 assert.equal(h.index.lookup('City',dates).venues[0].checkedAt,'2027-01-01T00:00:00Z');
 h.index.decideDraft(approver,update.id,accept);
 assert.equal(h.index.lookup('City',dates).venues[0].checkedAt,'2027-01-02T00:00:00Z');
});
