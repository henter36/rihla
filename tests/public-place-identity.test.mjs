import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openFixturePublicIndex,openPublicIndex} from '../server/public-index.mjs';

const DAY=86400000,now=Date.parse('2027-01-01T00:00:00Z');
const sources=['one','two'].map(id=>({id,host:id+'.example.org',pathPrefix:'/culture',
 permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic test',
 approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true}));
const policy={version:1,policies:sources};
const dates={startDate:'2027-01-02',endDate:'2027-01-03'};
const editor={id:'editor',roles:['library_editor']},approver={id:'approver',roles:['library_approver']};
const batch=(venues=[],sessions=[])=>({version:1,venues,sessions});
const venue=(id='one',key='branch-1',extra={})=>({policyId:id,sourceKey:key,destination:'City',name:'Museum',
 aliases:['Museu'],city:'City',country:'ES',sourceUrl:'https://'+id+'.example.org/culture/'+key,
 checkedAt:'2027-01-01T00:00:00Z',...extra});
const session=id=>({policyId:'one',sourceKey:'exhibition',destination:'City',name:'Exhibition',venueId:id,
 date:'2027-01-02',zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://one.example.org/culture/exhibition',
 checkedAt:'2027-01-01T00:00:00Z'});
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-stable-place-')),path=join(dir,'index.sqlite');
 let at=now,db=openFixturePublicIndex(path,policy,{clock:()=>at});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 return {path,get db(){return db},advance:ms=>{at+=ms},stamp:()=>new Date(at).toISOString(),
  reopen(p=policy,fixture=true){db.close();db=(fixture?openFixturePublicIndex:openPublicIndex)(path,p,{clock:()=>at})},
  inspect(){const read=new DatabaseSync(path,{readOnly:true});try{return {
   entities:read.prepare('SELECT id FROM public_place_entities ORDER BY id').all().map(r=>r.id),
   links:read.prepare('SELECT * FROM public_place_source_links ORDER BY observation_id').all()
  }}finally{read.close()}}};
}
const forId=(db,id)=>db.placeIdentityForObservation(id).placeId;

test('a place has an independent UUID; freshness expiry and re-observation do not erase its identity',t=>{
 const h=setup(t),[sourceId,b,c]=h.db.importBatch(batch([venue(),venue('one','branch-2'),venue('two')])).venues;
 const identity=forId(h.db,sourceId);
 assert.match(identity,/^[a-f0-9-]{36}$/);
 assert.equal(new Set([identity,forId(h.db,b),forId(h.db,c)]).size,3,'same label never identifies separate branches or sources');
 const event=h.db.importBatch(batch([],[session(sourceId)])).sessions[0];
 assert.throws(()=>h.db.placeIdentityForObservation(event),{code:'INDEX_PLACE_IDENTITY_INPUT_INVALID'});
 h.advance(DAY);
 h.db.importBatch(batch([venue('one','branch-1',{name:'Museu',aliases:['Museum','المتحف'],checkedAt:h.stamp(),
  sourceUrl:'https://one.example.org/culture/new-page'})]));
 assert.equal(forId(h.db,sourceId),identity);
 h.reopen();
 assert.equal(forId(h.db,sourceId),identity);
 h.advance(30*DAY);
 assert.deepEqual(h.db.lookup('City',dates).venues,[]);
 assert.deepEqual(h.db.resolvePlaceIdentity(identity),{placeId:identity,identityState:'source_linked',
  observations:[{placeId:identity,observationId:sourceId,observationState:'refresh_required',
   identityBasis:'exact_source_continuity',branchIdentityVerified:false}]});
 h.db.importBatch(batch([venue('one','branch-1',{name:'Museu',aliases:['Museum'],checkedAt:h.stamp()})]));
 assert.equal(forId(h.db,sourceId),identity);
 assert.equal(h.db.lookup('City',dates).venues[0].id,sourceId);
 assert.equal(Object.hasOwn(h.db.lookup('City',dates).venues[0],'placeId'),false,'no implicit HTTP envelope change');
});

test('changing freshness or outbound permission does not change the place identity during continuous storage rights',t=>{
 const h=setup(t),id=h.db.importBatch(batch([venue()])).venues[0],place=forId(h.db,id);
 const adjusted={version:1,policies:sources.map(p=>({...p,venueDays:10,allowSearchHints:false}))};
 h.advance(DAY);h.reopen(adjusted);
 assert.deepEqual(h.db.lookup('City',dates).venues,[]);
 assert.equal(h.db.placeIdentityForObservation(id).observationState,'refresh_required');
 h.db.importBatch(batch([venue('one','branch-1',{checkedAt:h.stamp()})]));
 assert.equal(forId(h.db,id),place);
 assert.deepEqual(h.db.lookup('City',dates).hints,[]);
});

test('rights withdrawal removes all source-derived aliases while the opaque place ID remains; renewed rights do not resurrect it',t=>{
 const h=setup(t),id=h.db.importBatch(batch([venue()])).venues[0],place=forId(h.db,id);
 h.reopen({version:1,policies:[]});
 assert.equal(h.db.placeIdentityForObservation(id),null);
 assert.deepEqual(h.db.resolvePlaceIdentity(place),{placeId:place,observations:[],identityState:'unlinked'});
 assert.deepEqual(h.inspect(),{entities:[place],links:[]});
 h.reopen();
 h.db.importBatch(batch([venue()]));
 assert.notEqual(forId(h.db,id),place);
 assert.equal(h.db.resolvePlaceIdentity(place).identityState,'unlinked');
});

test('expired or changed permission basis cannot be treated as continuous storage permission',t=>{
 const h=setup(t),short={version:1,policies:sources.map(p=>({...p,approvedUntil:'2027-01-03T00:00:00Z'}))};
 h.reopen(short);
 const id=h.db.importBatch(batch([venue()])).venues[0],first=forId(h.db,id);
 h.advance(3*DAY);h.reopen();
 assert.equal(h.db.placeIdentityForObservation(id),null);
 assert.equal(h.db.resolvePlaceIdentity(first).identityState,'unlinked');
 h.db.importBatch(batch([venue('one','branch-1',{checkedAt:h.stamp()})]));
 const second=forId(h.db,id);
 assert.notEqual(first,second);
 h.reopen({version:1,policies:sources.map(p=>({...p,permissionBasis:'new storage grant'}))});
 assert.equal(h.db.placeIdentityForObservation(id),null);
 assert.deepEqual(h.db.resolvePlaceIdentity(second).observations,[]);
});

test('material name/locality ambiguity cannot silently reassign an old place to a new observation',t=>{
 const h=setup(t),id=h.db.importBatch(batch([venue()])).venues[0],old=forId(h.db,id);
 h.advance(DAY);
 h.db.importBatch(batch([venue('one','branch-1',{name:'Different branch',aliases:[],checkedAt:h.stamp()})]));
 assert.notEqual(forId(h.db,id),old);
 assert.deepEqual(h.db.resolvePlaceIdentity(old),{placeId:old,observations:[],identityState:'unlinked'});
 const latest=forId(h.db,id);
 h.advance(30*DAY);
 h.db.importBatch(batch([venue('one','branch-1',{name:'Different branch',aliases:[],city:'Other city',checkedAt:h.stamp()})]));
 assert.notEqual(forId(h.db,id),latest);
 assert.equal(h.db.resolvePlaceIdentity(latest).identityState,'unlinked');
});

test('legacy approved observations are backfilled in the same DB without rewriting legacy reviewed group identities',t=>{
 const h=setup(t),[a,b]=h.db.importBatch(batch([venue(),venue('two')])).venues;
 const pending=h.db.proposeIdentityLink(editor,{leftId:a,rightId:b,basis:'verified_branch_identity'});
 const canonical=h.db.decideIdentityLink(approver,pending.id,{decision:'approve',confirmSameEntity:true}).canonicalId;
 // Remove only the new tables to emulate the pre-upgrade index with real
 // source rows and reviewed legacy links. Reopening must migrate safely.
 const raw=new DatabaseSync(h.path);try{raw.exec('DROP TABLE public_place_reviewed_members; DROP TABLE public_place_reviewed_aliases; DROP TABLE public_place_source_links; DROP TABLE public_place_entities')}finally{raw.close()}
 h.reopen();
 assert.ok(h.db.lookup('City',dates).venues.every(row=>row.canonicalId===canonical));
 const first=forId(h.db,a),second=forId(h.db,b);
 assert.notEqual(first,second,'source anchors remain resolvable');
 assert.equal(h.db.placeIdentityForObservation(a).canonicalPlaceId,canonical);
 assert.equal(h.db.placeIdentityForObservation(b).canonicalPlaceId,canonical);
 h.reopen();
 assert.deepEqual([forId(h.db,a),forId(h.db,b)],[first,second]);
 assert.equal(h.db.resolvePlaceIdentity(canonical).observations.length,2);
});

test('normal reviewed publication writes identity in the same transaction, and a failed batch leaves no orphan anchor',t=>{
 const h=setup(t),invalid='venue:'+'a'.repeat(64);
 assert.throws(()=>h.db.importBatch(batch([venue()],[session(invalid)])),{code:'INDEX_VENUE_REFERENCE_REQUIRED'});
 assert.deepEqual(h.inspect(),{entities:[],links:[]});
 h.reopen(policy,false);
 assert.throws(()=>h.db.importBatch(batch([venue()])),{code:'INDEX_IMPORT_REVIEW_REQUIRED'});
 const draft=h.db.stageDraft(editor,batch([venue()]));
 const result=h.db.decideDraft(approver,draft.id,{decision:'approve',reason:'source_verified'});
 assert.equal(result.published,true);
 const place=forId(h.db,result.itemId);
 assert.deepEqual(h.inspect().entities,[place]);
 assert.equal(h.inspect().links.length,1);
});

function link(db,leftId,rightId){
 const pending=db.proposeIdentityLink(editor,{leftId,rightId,basis:'verified_branch_identity'});
 return db.decideIdentityLink(approver,pending.id,{decision:'approve',confirmSameEntity:true}).canonicalId;
}
test('trusted date refresh leaves a currently reviewed cross-source identity intact',t=>{
 const h=setup(t),[a,b]=h.db.importBatch(batch([venue(),venue('two')])).venues;
 link(h.db,a,b);
 const before=h.db.lookup('City',dates).venues,identity=h.db.placeIdentityForObservation(a);
 h.advance(DAY);
 const result=h.db.ingestTrustedPublicVenueObservations([venue('one','branch-1',{checkedAt:h.stamp()})]);
 assert.equal(result.reviewRequired,1);assert.equal(result.refreshed,0);
 assert.deepEqual(h.db.placeIdentityForObservation(a),identity);
 assert.deepEqual(h.db.lookup('City',dates).venues,before);
});

test('approved cross-source identity survives freshness, re-observation, and review with new legacy group ID',t=>{
 const h=setup(t),[a,b]=h.db.importBatch(batch([venue(),venue('two')])).venues;
 const first=forId(h.db,a),second=forId(h.db,b);
 const canonical=link(h.db,a,b);
 // The previous IDs still resolve, and a new choice can use the shared ID.
 assert.equal(forId(h.db,a),first);
 assert.equal(forId(h.db,b),second);
 assert.equal(h.db.resolvePlaceIdentity(first).canonicalPlaceId,canonical);
 assert.equal(h.db.resolvePlaceIdentity(second).canonicalPlaceId,canonical);
 assert.equal(h.db.placeIdentityForObservation(a).branchIdentityVerified,true);
 assert.equal(h.db.resolvePlaceIdentity(canonical).observations.length,2);
 h.advance(31*DAY);h.reopen();
 assert.ok(h.db.resolvePlaceIdentity(canonical).observations.every(row=>row.observationState==='refresh_required'&&!row.branchIdentityVerified));
 assert.deepEqual(h.db.lookup('City',dates).venues,[]);
 h.db.importBatch(batch([venue('one','branch-1',{checkedAt:h.stamp()}),venue('two','branch-1',{checkedAt:h.stamp()})]));
 assert.deepEqual([forId(h.db,a),forId(h.db,b)],[first,second]);
 assert.equal(h.db.placeIdentityForObservation(a).canonicalPlaceId,canonical);
 assert.equal(h.db.placeIdentityForObservation(a).branchIdentityVerified,false);
 const freshGroup=link(h.db,a,b);
 assert.notEqual(freshGroup,canonical,'legacy snapshot identity is separate');
 assert.equal(h.db.placeIdentityForObservation(b).canonicalPlaceId,canonical);
 assert.equal(h.db.placeIdentityForObservation(b).branchIdentityVerified,true);
 h.db.unlinkIdentity(approver,freshGroup);
 assert.equal(h.db.resolvePlaceIdentity(canonical).identityState,'unlinked');
 assert.equal(h.db.resolvePlaceIdentity(first).observations.length,1);
 assert.equal(Object.hasOwn(h.db.placeIdentityForObservation(a),'canonicalPlaceId'),false);
 assert.ok(h.db.lookup('City',dates).venues.every(row=>row.canonicalId===null));
});
test('source rights withdrawal removes its reviewed membership without destroying the surviving common identity',t=>{
 const h=setup(t),[a,b]=h.db.importBatch(batch([venue(),venue('two')])).venues;
 const aAnchor=forId(h.db,a),bAnchor=forId(h.db,b),canonical=link(h.db,a,b);
 h.reopen({version:1,policies:[sources[1]]});
 assert.equal(h.db.placeIdentityForObservation(a),null);
 assert.equal(h.db.resolvePlaceIdentity(aAnchor).identityState,'unlinked');
 const surviving=h.db.resolvePlaceIdentity(canonical);
 assert.deepEqual(surviving.observations.map(row=>row.observationId),[b]);
 assert.equal(surviving.observations[0].branchIdentityVerified,false);
 assert.equal(h.db.resolvePlaceIdentity(bAnchor).canonicalPlaceId,canonical);
 h.reopen(policy);
 h.db.importBatch(batch([venue()]));
 assert.notEqual(forId(h.db,a),aAnchor);
 assert.equal(Object.hasOwn(h.db.placeIdentityForObservation(a),'canonicalPlaceId'),false);
});
test('material reassignment detaches only the changed observation; prior reviewed link can be explicitly revoked after expiry',t=>{
 const h=setup(t),[a,b]=h.db.importBatch(batch([venue(),venue('two')])).venues;
 const anchor=forId(h.db,a),canonical=link(h.db,a,b);
 h.advance(DAY);h.db.importBatch(batch([venue('one','branch-1',{name:'Unrelated',aliases:[],checkedAt:h.stamp()})]));
 assert.notEqual(forId(h.db,a),anchor);
 assert.equal(Object.hasOwn(h.db.placeIdentityForObservation(a),'canonicalPlaceId'),false);
 assert.equal(h.db.resolvePlaceIdentity(anchor).identityState,'unlinked');
 assert.deepEqual(h.db.resolvePlaceIdentity(canonical).observations.map(row=>row.observationId),[b]);
 h.db.unlinkIdentity(approver,canonical);
 assert.equal(h.db.resolvePlaceIdentity(canonical).identityState,'unlinked');
 assert.equal(Object.hasOwn(h.db.placeIdentityForObservation(b),'canonicalPlaceId'),false);
});
test('expired legacy group is no shortcut to linking a distinct key on the same source host',t=>{
 const h=setup(t),[a,b,c]=h.db.importBatch(batch([venue(),venue('two'),venue('one','branch-2')])).venues;
 const canonical=link(h.db,a,b),cAnchor=forId(h.db,c);
 h.advance(DAY);h.db.importBatch(batch([venue('one','branch-1',{checkedAt:h.stamp()})]));
 assert.ok(h.db.lookup('City',dates).venues.every(row=>row.canonicalId===null));
 assert.throws(()=>link(h.db,b,c),{code:'INDEX_IDENTITY_LINK_CONFLICT'});
 assert.equal(h.db.resolvePlaceIdentity(canonical).observations.length,2);
 assert.equal(forId(h.db,c),cAnchor);
 assert.equal(Object.hasOwn(h.db.placeIdentityForObservation(c),'canonicalPlaceId'),false);
});
test('two established durable groups require separate reconciliation even when legacy snapshots expired',t=>{
 const h=setup(t),[a,b,c,d]=h.db.importBatch(batch([venue(),venue('two'),venue('one','branch-2'),venue('two','branch-2')])).venues;
 const one=link(h.db,a,b),two=link(h.db,c,d);
 h.advance(DAY);h.db.importBatch(batch([venue('one','branch-1',{checkedAt:h.stamp()}),venue('one','branch-2',{checkedAt:h.stamp()})]));
 assert.ok(h.db.lookup('City',dates).venues.every(row=>row.canonicalId===null));
 assert.throws(()=>link(h.db,a,d),{code:'INDEX_IDENTITY_GROUP_MERGE_REVIEW_REQUIRED'});
 assert.equal(h.db.placeIdentityForObservation(a).canonicalPlaceId,one);
 assert.equal(h.db.placeIdentityForObservation(d).canonicalPlaceId,two);
 assert.equal(h.db.resolvePlaceIdentity(one).observations.length,2);
 assert.equal(h.db.resolvePlaceIdentity(two).observations.length,2);
});

const withPageQuery={version:1,policies:[{...sources[0],pageQuery:{pathPrefix:'/culture',params:[{name:'page',format:'positive-integer',required:true}]}},sources[1]]};
const queryVenue=(key='query',extra={})=>venue('one',key,{sourceUrl:'https://one.example.org/culture/'+key+'?page=1',...extra});
test('query scope withdrawal detaches affected stale identity links only, without resurrection',t=>{
 const h=setup(t);h.reopen(withPageQuery);
 const [queryId,plainId,otherId]=h.db.importBatch(batch([queryVenue(),venue(),venue('two')])).venues;
 const [queryAnchor,plainAnchor,otherAnchor]=[queryId,plainId,otherId].map(id=>forId(h.db,id));
 h.advance(31*DAY);
 assert.deepEqual(h.db.lookup('City',dates).venues,[]);
 assert.equal(h.db.placeIdentityForObservation(queryId).observationState,'refresh_required');
 h.reopen();
 assert.equal(h.db.placeIdentityForObservation(queryId),null);
 assert.equal(h.db.resolvePlaceIdentity(queryAnchor).identityState,'unlinked');
 assert.equal(forId(h.db,plainId),plainAnchor);
 assert.equal(forId(h.db,otherId),otherAnchor);
 h.reopen(withPageQuery);
 h.db.importBatch(batch([queryVenue('query',{checkedAt:h.stamp()})]));
 assert.notEqual(forId(h.db,queryId),queryAnchor);
 assert.equal(h.db.resolvePlaceIdentity(queryAnchor).identityState,'unlinked');
});
test('query rule narrowing invalidates query identity continuity without changing plain links',t=>{
 const h=setup(t);h.reopen(withPageQuery);
 const [queryId,plainId]=h.db.importBatch(batch([queryVenue(),venue()])).venues;
 const q=forId(h.db,queryId),plain=forId(h.db,plainId);
 const narrowed={version:1,policies:[{...withPageQuery.policies[0],pageQuery:{pathPrefix:'/culture',params:[{name:'page',format:'literal',value:'2',required:true}]}},sources[1]]};
 h.reopen(narrowed);
 assert.equal(h.db.placeIdentityForObservation(queryId),null);
 assert.deepEqual(h.db.resolvePlaceIdentity(q).observations,[]);
 assert.equal(forId(h.db,plainId),plain);
 assert.throws(()=>h.db.importBatch(batch([queryVenue()])),{code:'INDEX_STORAGE_NOT_AUTHORIZED'});
});

test('equivalent query rule order and a switch to a permitted plain page preserve source identity',t=>{
 const h=setup(t);
 const first=withPageQuery.policies[0],params=[...first.pageQuery.params,{name:'mode',format:'literal',value:'public',required:false}];
 const p={...first,pageQuery:{pathPrefix:'/culture',params}};
 h.reopen({version:1,policies:[p,sources[1]]});
 const id=h.db.importBatch(batch([queryVenue()])).venues[0],anchor=forId(h.db,id);
 h.advance(DAY);
 h.reopen({version:1,policies:[{...p,pageQuery:{...p.pageQuery,params:params.toReversed()}},sources[1]]});
 assert.equal(forId(h.db,id),anchor);
 h.db.importBatch(batch([venue('one','query',{checkedAt:h.stamp()})]));
 assert.equal(forId(h.db,id),anchor);
 h.reopen();
 assert.equal(forId(h.db,id),anchor);
});
function simulateLegacySignatures(h){
 const p=sources[0],legacy=createHash('sha256').update(JSON.stringify([p.id,p.host,p.pathPrefix,p.permission,p.permissionBasis])).digest('hex');
 const raw=new DatabaseSync(h.path);
 try{raw.prepare('UPDATE public_place_source_links SET rights_signature=? WHERE policy_id=?').run(legacy,p.id)}finally{raw.close()}
}
test('legacy scope migration preserves provable links but detaches an ambiguous link without its source page',t=>{
 const h=setup(t);h.reopen(withPageQuery);
 const older=new Date(now-29*DAY).toISOString();
 const [q,plain,unknown]=h.db.importBatch(batch([queryVenue(),venue(),queryVenue('stale',{checkedAt:older})])).venues;
 const [qAnchor,plainAnchor,unknownAnchor]=[q,plain,unknown].map(id=>forId(h.db,id));
 h.advance(2*DAY);
 assert.equal(h.db.placeIdentityForObservation(unknown).observationState,'refresh_required');
 simulateLegacySignatures(h);h.reopen(withPageQuery);
 assert.equal(forId(h.db,q),qAnchor);
 assert.equal(forId(h.db,plain),plainAnchor);
 assert.equal(h.db.placeIdentityForObservation(unknown),null);
 assert.equal(h.db.resolvePlaceIdentity(unknownAnchor).identityState,'unlinked');
 // A legacy query link with a known page also cannot migrate under a grant
 // that no longer allows that page; the plain record's scope is still valid.
 simulateLegacySignatures(h);h.reopen();
 assert.equal(h.db.placeIdentityForObservation(q),null);
 assert.equal(forId(h.db,plain),plainAnchor);
});

test('changed query rule preserves a still-permitted page only while its scope can be proved',t=>{
 const h=setup(t);h.reopen(withPageQuery);
 const older=new Date(now-29*DAY).toISOString();
 const [known,stale]=h.db.importBatch(batch([queryVenue(),queryVenue('old',{checkedAt:older})])).venues;
 const [knownAnchor,staleAnchor]=[known,stale].map(id=>forId(h.db,id));
 h.advance(2*DAY);
 assert.equal(h.db.placeIdentityForObservation(stale).observationState,'refresh_required');
 const p=withPageQuery.policies[0],widened={...p,pageQuery:{...p.pageQuery,params:[...p.pageQuery.params,{name:'mode',format:'literal',value:'public',required:false}]}};
 h.reopen({version:1,policies:[widened,sources[1]]});
 assert.equal(forId(h.db,known),knownAnchor);
 assert.equal(h.db.placeIdentityForObservation(stale),null);
 assert.equal(h.db.resolvePlaceIdentity(staleAnchor).identityState,'unlinked');
});

test('withdrawing query scope removes only that source from an approved shared identity',t=>{
 const h=setup(t);h.reopen(withPageQuery);
 const [q,other]=h.db.importBatch(batch([queryVenue(),venue('two')])).venues;
 const [qAnchor,otherAnchor]=[q,other].map(id=>forId(h.db,id));
 const canonical=link(h.db,q,other);
 h.reopen();
 assert.equal(h.db.resolvePlaceIdentity(qAnchor).identityState,'unlinked');
 assert.equal(h.db.placeIdentityForObservation(q),null);
 assert.equal(forId(h.db,other),otherAnchor);
 assert.deepEqual(h.db.resolvePlaceIdentity(canonical).observations.map(row=>row.observationId),[other]);
});
