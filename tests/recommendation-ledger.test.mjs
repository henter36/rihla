import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openRecommendationLedger,recommendationPolicyTemplate} from '../server/recommendation-ledger.mjs';
const DAY=86400000,now=Date.parse('2027-01-01T00:00:00Z');
const index={version:1,policies:[{id:'local',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:false}]};
const grant={id:'licensed',mode:'identity',indexPolicyId:'local',permissionBasis:'synthetic explicit ledger rights',approvedUntil:'2027-12-31T00:00:00Z',retentionDays:7};
const aggregate={id:'counts',mode:'aggregate',permissionBasis:'synthetic aggregate and random event dedup permission',approvedUntil:grant.approvedUntil,retentionDays:7};
const policy={version:1,engineVersions:['fixture_v1'],grants:[grant,aggregate]};
const editor={id:'editor',roles:['library_editor']};
const observation=key=>({version:1,venues:[{policyId:'local',sourceKey:key,destination:'City',name:'Public venue '+key,aliases:[],city:'City',country:'ES',sourceUrl:'https://example.org/culture/'+key,checkedAt:'2027-01-01T00:00:00Z'}],sessions:[]});
const event=(surface,key)=>({eventId:randomUUID(),grantId:'licensed',surface,engineVersion:'fixture_v1',observation:observation(key)});
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-ledger-')),path=join(dir,'ledger.sqlite');let n=now,db=openRecommendationLedger(path,policy,index,{clock:()=>n});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 return {path,get db(){return db},advance:ms=>n+=ms,reopen(p=policy,i=index){db.close();db=openRecommendationLedger(path,p,i,{clock:()=>n})}};
}
test('six delivered recommendations across itinerary, alternatives and discovery appear without selection or publication',t=>{
 const h=setup(t),events=[...['a','b','c'].map(k=>event('itinerary',k)),...['d','e'].map(k=>event('alternative',k)),event('discovery','f')];
 for(const e of events)assert.equal(h.db.recordDelivered(e).status,'identity_counted');
 h.reopen();
 assert.equal(h.db.recordDelivered(events[0]).status,'duplicate');
 const r=h.db.reviewQueue(editor);assert.equal(r.distinctIdentities,6);assert.equal(r.identifiedDeliveries,6);
 assert.deepEqual(r.bySurface,{discovery:1,itinerary:3,alternative:2,replan:0});assert.equal(r.published,false);
 assert.equal(r.semantics,'delivered_not_viewed_or_visited');
 assert.equal(h.db.recordDelivered(event('replan','a')).counted,true);
 assert.equal(h.db.reviewQueue(editor).items[0].deliveries,2);
});
test('restricted source counts only with explicit aggregate grant; unknown source leaves no row or event ID',t=>{
 const h=setup(t),base={eventId:randomUUID(),grantId:'counts',surface:'discovery',engineVersion:'fixture_v1'};
 assert.throws(()=>h.db.recordDelivered({...base,observation:observation('FORBIDDEN')}),{code:'RECOMMENDATION_AGGREGATE_IDENTITY_FORBIDDEN'});
 assert.equal(h.db.recordDelivered(base).status,'aggregate_only_counted');
 const denied={...base,eventId:randomUUID(),grantId:'unlicensed',observation:observation('PRIVATE_RESTRICTED')};
 assert.equal(h.db.recordDelivered(denied).status,'not_retained');
 const q=h.db.reviewQueue(editor);assert.equal(q.aggregateOnlyDeliveries,1);assert.equal(q.items.length,0);assert.equal(q.unrecordableDeliveries,'unknown');
 const raw=new DatabaseSync(h.path);try{
 const data=JSON.stringify([raw.prepare('SELECT * FROM recommendation_daily').all(),raw.prepare('SELECT * FROM recommendation_events').all()]);
 assert.ok(!data.includes(denied.eventId));assert.ok(!data.includes('PRIVATE_RESTRICTED'));assert.ok(!data.includes('FORBIDDEN'));
 assert.equal(raw.prepare('SELECT body FROM recommendation_daily').get().body,null);
 }finally{raw.close()}
});
test('rejects private fields and unauthorized review roles; no default license',t=>{
 const h=setup(t),e=event('discovery','a');
 for(const field of ['tripId','userId','query','coordinates','bookingId'])assert.throws(()=>h.db.recordDelivered({...e,[field]:'private'}),{code:'RECOMMENDATION_EVENT_INVALID'});
 assert.throws(()=>h.db.recordDelivered({...e,observation:{...e.observation,venues:[{...e.observation.venues[0],preferences:'private'}]}}),{code:'INDEX_VENUE_INVALID'});
 for(const role of ['traveler','support','support_dispatch','library','library_audit'])assert.throws(()=>h.db.reviewQueue({id:'u',roles:[role]}),{code:'RECOMMENDATION_FORBIDDEN'});
 h.reopen(recommendationPolicyTemplate());assert.deepEqual(h.db.reviewQueue(editor).items,[]);
});
test('revoked or changed source rights purge identities and event IDs; aggregate remains separate',t=>{
 const h=setup(t);h.db.recordDelivered(event('discovery','a'));
 h.db.recordDelivered({eventId:randomUUID(),grantId:'counts',surface:'alternative',engineVersion:'fixture_v1'});
 h.reopen(policy,{version:1,policies:[]});assert.equal(h.db.reviewQueue(editor).identifiedDeliveries,0);assert.equal(h.db.reviewQueue(editor).aggregateOnlyDeliveries,1);
 h.reopen();assert.equal(h.db.reviewQueue(editor).identifiedDeliveries,0);
 h.advance(7*DAY);assert.equal(h.db.reviewQueue(editor).aggregateOnlyDeliveries,0);
});
test('separate sessions of one venue retain distinct identity and no price or availability',t=>{
 const h=setup(t);const venue='venue:'+'a'.repeat(64);
 const session=date=>({version:1,venues:[],sessions:[{policyId:'local',sourceKey:'event',destination:'City',name:'Public workshop',venueId:venue,date,zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://example.org/culture/event',checkedAt:'2027-01-01T00:00:00Z'}]});
 for(const d of ['2027-01-02','2027-01-03'])h.db.recordDelivered({...event('alternative','a'),observation:session(d)});
 assert.equal(h.db.reviewQueue(editor).distinctIdentities,2);
 h.advance(2*DAY);assert.equal(h.db.reviewQueue(editor).distinctIdentities,0);
});
