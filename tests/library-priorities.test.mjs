import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openFixturePublicIndex as openPublicIndex} from '../server/public-index.mjs';
import {openRecommendationLedger} from '../server/recommendation-ledger.mjs';
import {prioritizeRecommendations} from '../server/library-priorities.mjs';
const now=Date.parse('2027-01-03T12:00:00Z');
const policies=['one','two','ending'].map(id=>({id,host:id+'.example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic only',approvedUntil:id==='ending'?'2027-01-06T00:00:00Z':'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:false}));
const policy={version:1,policies};
const grants=policies.map(p=>({id:p.id,mode:'identity',indexPolicyId:p.id,permissionBasis:'synthetic',approvedUntil:p.approvedUntil,retentionDays:7,allowDraftHandoff:p.id!=='two'}));
const ledgerPolicy={version:1,engineVersions:['fixture'],grants:[...grants,{id:'aggregate',mode:'aggregate',permissionBasis:'synthetic',approvedUntil:'2027-12-31T00:00:00Z',retentionDays:7}]};
const editor={id:'editor',roles:['library_editor']},approver={id:'approver',roles:['library_approver']};
const v=(sourceKey,policyId='one',extra={})=>({policyId,sourceKey,destination:'City',name:'Venue '+sourceKey,aliases:[],city:'City',country:'ES',sourceUrl:'https://'+policyId+'.example.org/culture/'+sourceKey,checkedAt:'2027-01-03T10:00:00Z',...extra});
const batch=(venues=[],sessions=[])=>({version:1,venues,sessions});
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-priorities-')),index=openPublicIndex(join(dir,'index.sqlite'),policy,{clock:()=>now}),ledger=openRecommendationLedger(join(dir,'ledger.sqlite'),ledgerPolicy,policy,{clock:()=>now});
 t.after(()=>{ledger.close();index.close();rmSync(dir,{recursive:true,force:true})});
 function record(raw,n=1){const o=raw.venues[0]??raw.sessions[0];for(let i=0;i<n;i++)ledger.recordDelivered({eventId:randomUUID(),grantId:o.policyId,surface:'discovery',engineVersion:'fixture',observation:raw})}
 function report(p=editor){const q=ledger.reviewQueue(p);return prioritizeRecommendations(q,index.recommendationContext(p,q.items))}
 return {index,ledger,record,report};
}
test('live review priorities distinguish new, update, pending, exclusion and license needs',t=>{
 const h=setup(t),[old,blocked]=h.index.importBatch(batch([v('old','one',{checkedAt:'2027-01-02T00:00:00Z'}),v('blocked')])).venues;
 const p=h.index.proposeExclusion(editor,{itemId:blocked,reason:'safety_review',until:'2027-01-05T00:00:00Z'});h.index.decideExclusion(approver,p.id,{decision:'approve',confirmScope:true});
 h.index.stageDraft(editor,batch([v('pending')]));
 for(const [k,g,n] of [['new','one',4],['old','one',2],['blocked','one',30],['pending','one',3],['no-handoff','two',10],['rights-ending','ending',1]])h.record(batch([v(k,g)]),n);
 h.ledger.recordDelivered({eventId:randomUUID(),grantId:'aggregate',surface:'discovery',engineVersion:'fixture'});
 const r=h.report(),byName=new Map(r.items.map(x=>[x.name,x]));
 assert.equal(byName.get('Venue new').action,'prepare_new_draft');assert.equal(byName.get('Venue new').canStage,true);
 assert.equal(byName.get('Venue old').action,'prepare_update_draft');
 assert.equal(byName.get('Venue blocked').action,'respect_exclusion');assert.equal(byName.get('Venue blocked').score,0);assert.equal(byName.get('Venue blocked').canStage,false);
 assert.equal(byName.get('Venue pending').action,'review_pending_draft');
 assert.equal(byName.get('Venue no-handoff').action,'review_handoff_permission');
 assert.equal(byName.get('Venue rights-ending').action,'review_source_permission');
 assert.equal(r.items[0].action,'review_source_permission');assert.equal(r.aggregateOnlyDeliveries,1);
 assert.equal(r.canPublish,false);assert.equal(h.index.listCatalog(editor).total,2);
 assert.ok(!JSON.stringify(r).includes('synthetic only'));
});
test('reviewed linked identity counts remain distinct from name-only leads and actual demand',t=>{
 const h=setup(t),a=v('museum'),b=v('museum','two'),[id1,id2]=h.index.importBatch(batch([a,b])).venues;
 const p=h.index.proposeIdentityLink(editor,{leftId:id1,rightId:id2,basis:'verified_branch_identity'});const group=h.index.decideIdentityLink(approver,p.id,{decision:'approve',confirmSameEntity:true}).canonicalId;
 h.record(batch([a]),3);h.record(batch([b]),2);h.record(batch([v('branch','one',{name:'Venue museum'})]),1);
 const r=h.report(),linked=r.items.filter(x=>x.canonicalId===group),other=r.items.find(x=>x.canonicalId===null);
 assert.equal(linked.length,2);assert.ok(linked.every(x=>x.linkedIdentityDeliveries===5&&x.inventoryCount===1));
 assert.deepEqual(linked.map(x=>x.deliveries).sort(),[2,3]);
 assert.equal(other.linkedIdentityDeliveries,1);assert.equal(other.action,'review_possible_identity');assert.equal(other.canStage,false);
});
test('past sessions and missing parents cannot be promoted and roles remain isolated',t=>{
 const h=setup(t),venueId='venue:'+'a'.repeat(64);
 const session=(sourceKey,date)=>({policyId:'one',sourceKey,destination:'City',name:sourceKey,venueId,date,zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://one.example.org/culture/'+sourceKey,checkedAt:'2027-01-03T10:00:00Z'});
 h.record(batch([],[session('past','2027-01-03')]),20);h.record(batch([],[session('future','2027-01-04')]));
 const r=h.report();assert.equal(r.items.find(x=>x.name==='past').action,'historical_session_only');assert.equal(r.items.find(x=>x.name==='future').action,'review_parent_venue');assert.ok(r.items.every(x=>!x.canStage));
 assert.throws(()=>h.report({id:'support',roles:['support']}),{code:'RECOMMENDATION_FORBIDDEN'});
});
