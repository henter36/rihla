import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openFixturePublicIndex} from '../server/public-index.mjs';

const day=86400000,start=Date.parse('2027-01-01T00:00:00Z');
const source=(id,allowSearchHints=true)=>({id,host:id+'.example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',
 permissionBasis:'synthetic test',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints});
const policy={version:1,policies:[source('public'),source('restricted',false)]};
const venue=(key='branch-1',sourceId='public',extra={})=>({policyId:sourceId,sourceKey:key,destination:'City',name:'Museum',
 aliases:['Museu','المتحف'],city:'City',country:'ES',sourceUrl:'https://'+sourceId+'.example.org/culture/'+key,checkedAt:new Date(start).toISOString(),...extra});
const batch=(venues=[],sessions=[])=>({version:1,venues,sessions});
const dates={startDate:'2027-01-02',endDate:'2027-01-03'};
const editor={id:'editor',roles:['library_editor']},approver={id:'reviewer',roles:['library_approver']};
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-model-library-')),path=join(dir,'index.sqlite');
 let now=start,db=openFixturePublicIndex(path,policy,{clock:()=>now});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 return {get db(){return db},advance(ms){now+=ms},reopen(p=policy){db.close();db=openFixturePublicIndex(path,p,{clock:()=>now})}};
}

test('model library resolves a public multilingual observation by name without dates and reuses its independent ID on reopen',t=>{
 const h=fixture(t),v=venue(),id=h.db.importBatch(batch([v])).venues[0];
 const expected={placeId:h.db.placeIdentityForObservation(id).placeId,canonicalPlaceId:null,name:v.name,aliases:v.aliases,city:'City',country:'ES',
  sourceUrl:v.sourceUrl,checkedAt:v.checkedAt,expiresAt:'2027-01-31T00:00:00.000Z',identityBasis:'exact_source_continuity',branchIdentityVerified:false,recheckRequired:true};
 const before=h.db.lookup('City',dates);
 assert.deepEqual(h.db.modelPlaceKnowledge({destination:' city ',query:'المتحف'}),
  {status:'index_examined',observations:[expected],canApprove:false,externalDiscoveryRequired:true});
 h.reopen();
 assert.deepEqual(h.db.modelPlaceKnowledge({destination:'City',query:'MUSEU'}).observations,[expected]);
 assert.deepEqual(h.db.lookup('City',dates),before);
 assert.deepEqual(h.db.modelPlaceKnowledge({destination:'Other'}).observations,[]);
 assert.deepEqual(h.db.modelPlaceKnowledge({destination:'City',query:'Unrelated'}).observations,[]);
});

test('same-named branches stay distinct and the model receives no source key, session, price or private policy fields',t=>{
 const h=fixture(t),v=venue(),ids=h.db.importBatch(batch([v,venue('branch-2'),venue('storage-only','restricted')])).venues;
 h.db.importBatch(batch([],[{policyId:'public',sourceKey:'session-secret',destination:'City',name:'Workshop',venueId:ids[0],
  date:'2027-01-02',zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://public.example.org/culture/event',checkedAt:v.checkedAt}]));
 const r=h.db.modelPlaceKnowledge({destination:'City',query:'Museum'}),rows=r.observations;
 assert.equal(rows.length,2);
 assert.equal(new Set(rows.map(x=>x.placeId)).size,2);
 assert.ok(rows.every(x=>x.canonicalPlaceId===null&&!x.branchIdentityVerified));
 assert.deepEqual(new Set(rows.map(x=>x.sourceUrl)),new Set([v.sourceUrl,venue('branch-2').sourceUrl]));
 for(const forbidden of ['storage-only','session-secret','Workshop','sourceKey','policyId','permissionBasis','price','availability','10:00']){
  assert.ok(!JSON.stringify(r).includes(forbidden),forbidden);
 }
});

test('expiry and rights revocation remove public facts without turning an identity into an eligible place',t=>{
 const h=fixture(t),id=h.db.importBatch(batch([venue()])).venues[0],placeId=h.db.placeIdentityForObservation(id).placeId;
 h.advance(30*day);
 assert.deepEqual(h.db.modelPlaceKnowledge({destination:'City'}).observations,[]);
 assert.equal(h.db.placeIdentityForObservation(id).placeId,placeId);
 h.db.importBatch(batch([venue('branch-1','public',{checkedAt:'2027-01-31T00:00:00Z'})]));
 assert.equal(h.db.modelPlaceKnowledge({destination:'City'}).observations[0].placeId,placeId);
 h.reopen({version:1,policies:[]});
 assert.deepEqual(h.db.modelPlaceKnowledge({destination:'City'}).observations,[]);
 assert.equal(h.db.placeIdentityForObservation(id),null);
});

test('exclusions take effect immediately and unauthorized rows cannot consume the model hint budget',t=>{
 const h=fixture(t);
 const ids=h.db.importBatch(batch([venue(),...Array.from({length:14},(_,i)=>venue('hidden-'+i,'restricted')),
  ...Array.from({length:14},(_,i)=>venue('other-'+i))])).venues;
 const d=h.db.proposeExclusion(editor,{itemId:ids[0],reason:'safety_review',until:'2027-01-06T00:00:00Z'});
 h.db.decideExclusion(approver,d.id,{decision:'approve',confirmScope:true});
 const rows=h.db.modelPlaceKnowledge({destination:'City'}).observations;
 assert.equal(rows.length,12);
 assert.ok(rows.every(x=>x.sourceUrl.includes('/other-')));
 assert.ok(!h.db.modelPlaceKnowledge({destination:'City',query:'Museum'}).observations.some(x=>x.sourceUrl===venue().sourceUrl));
});

test('model lookup rejects malformed or traveler-specific inputs',t=>{
 const {db}=fixture(t);
 for(const input of [null,{}, {destination:''},{destination:'City',query:[]},{destination:'City',travelerId:'private'},{destination:'City',query:'\n'}]){
  assert.throws(()=>db.modelPlaceKnowledge(input),{code:'INDEX_LOOKUP_INVALID'});
 }
});
