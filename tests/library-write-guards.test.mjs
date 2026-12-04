import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openPublicIndex,openFixturePublicIndex} from '../server/public-index.mjs';
const now=Date.parse('2027-01-03T12:00:00Z'),DAY=86400000;
const policy={version:1,policies:[{id:'local',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:false}]};
const editor={id:'editor',roles:['library_editor']},other={id:'other',roles:['library_editor']},approver={id:'approver',roles:['library_approver']};
const accept={decision:'approve',reason:'source_verified'};
const v=(key='museum',checkedAt='2027-01-03T00:00:00Z')=>({policyId:'local',sourceKey:key,destination:'City',name:key,aliases:[],city:'City',country:'ES',sourceUrl:'https://example.org/culture/'+key,checkedAt});
const batch=(venues=[],sessions=[])=>({version:1,venues,sessions});
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-write-')),path=join(dir,'index.sqlite');let n=now,db=openPublicIndex(path,policy,{clock:()=>n});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 return {path,get db(){return db},advance:ms=>n+=ms,reopen(){db.close();db=openPublicIndex(path,policy,{clock:()=>n})},
 publish(raw){const d=db.stageDraft(editor,raw);return db.decideDraft(approver,d.id,accept).itemId},
 exclude(itemId){const d=db.proposeExclusion(editor,{itemId,reason:'safety_review',until:'2027-01-06T00:00:00Z'});db.decideExclusion(approver,d.id,{decision:'approve',confirmScope:true});return d.id}
 };
}
test('ordinary index cannot directly import; fixture mode rejects non-example sources',t=>{
 const h=setup(t);
 assert.throws(()=>h.db.importBatch(batch([v()])),{code:'INDEX_IMPORT_REVIEW_REQUIRED'});
 assert.equal(h.db.listCatalog(editor).total,0);
 assert.throws(()=>openFixturePublicIndex(h.path,{version:1,policies:[{...policy.policies[0],host:'actual-source.invalid'}]},{clock:()=>now}),{code:'INDEX_FIXTURE_POLICY_INVALID'});
 assert.ok(h.publish(batch([v()])));
 assert.equal(h.db.listCatalog(editor).total,1);
});
test('manual and recommendation draft paths share pending lock without revealing other editor details',t=>{
 const h=setup(t),raw=batch([v()]),d=h.db.stageDraft(editor,raw);
 const duplicate=h.db.stageRecommendationDraft(other,raw);
 assert.equal(duplicate.status,'already_pending');assert.equal(duplicate.id,undefined);
 assert.equal(h.db.stageDraft(other,raw).status,'already_pending');
 assert.equal(h.db.listDrafts(other).length,0);assert.equal(h.db.listDrafts(approver).length,1);
 h.db.decideDraft(approver,d.id,accept);
 const second=batch([v('second')]),r=h.db.stageRecommendationDraft(other,second);
 assert.equal(h.db.stageDraft(editor,second).status,'already_pending');
 h.db.decideDraft(approver,r.id,accept);assert.equal(h.db.listCatalog(editor).total,2);
});
test('recommendation excluded after staging is blocked at approval, even after reopen; manual maintenance preserves exclusion',t=>{
 const h=setup(t),id=h.publish(batch([v()])),update=batch([v('museum','2027-01-03T10:00:00Z')]);
 const draft=h.db.stageRecommendationDraft(editor,update);
 h.exclude(id);h.reopen();
 assert.throws(()=>h.db.decideDraft(approver,draft.id,accept),{code:'INDEX_RECOMMENDATION_EXCLUDED'});
 h.db.decideDraft(approver,draft.id,{decision:'reject',reason:'other'});
 assert.throws(()=>h.db.stageRecommendationDraft(editor,update),{code:'INDEX_RECOMMENDATION_EXCLUDED'});
 const manual=h.db.stageDraft(editor,update);assert.equal(h.db.decideDraft(approver,manual.id,accept).published,true);
 assert.equal(h.db.recommendationEligibility(id).status,'excluded');
});
test('legacy pending recommendation origin is restored from audit before approval',t=>{
 const h=setup(t),id=h.publish(batch([v()])),draft=h.db.stageRecommendationDraft(editor,batch([v('museum','2027-01-03T10:00:00Z')]));
 const raw=new DatabaseSync(h.path);try{raw.exec('DELETE FROM public_recommendation_drafts')}finally{raw.close()}
 h.exclude(id);h.reopen();
 assert.throws(()=>h.db.decideDraft(approver,draft.id,accept),{code:'INDEX_RECOMMENDATION_EXCLUDED'});
});
test('past sessions and excluded parent are blocked from recommendation handoff and approval',t=>{
 const h=setup(t),venueId=h.publish(batch([v()]));
 const session=(date,key)=>({policyId:'local',sourceKey:key,destination:'City',name:key,venueId,date,zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://example.org/culture/'+key,checkedAt:'2027-01-03T00:00:00Z'});
 assert.throws(()=>h.db.stageRecommendationDraft(editor,batch([],[session('2027-01-03','past')])),{code:'INDEX_RECOMMENDATION_SESSION_EXPIRED'});
 const d=h.db.stageRecommendationDraft(editor,batch([],[session('2027-01-04','future')]));
 h.advance(DAY);assert.throws(()=>h.db.decideDraft(approver,d.id,accept),{code:'INDEX_RECOMMENDATION_SESSION_EXPIRED'});
 h.exclude(venueId);
 assert.throws(()=>h.db.stageRecommendationDraft(editor,batch([],[session('2027-01-05','next')])),{code:'INDEX_RECOMMENDATION_EXCLUDED'});
});
