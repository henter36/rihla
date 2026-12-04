import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createLibraryFixture} from '../server/library-fixture.mjs';
async function setup(t){
 const f=createLibraryFixture();
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 t.after(async()=>{await new Promise(r=>f.server.close(r));f.cleanup()});
 const base='http://127.0.0.1:'+f.server.address().port;
 async function req(who,path,data,status=200,extra={}){
  const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{...(who?{Authorization:'Bearer '+f.accounts[who].token}:{}),...(data===undefined?{}:{'Content-Type':'application/json'}),...extra},...(data===undefined?{}:{body:JSON.stringify(data)})});
  assert.equal(r.status,status,path);assert.equal(r.headers.get('cache-control'),'no-store');return r.json();
 }
 return {...f,req};
}
test('session scoped routes never trust role headers or grant support access',async t=>{
 const h=await setup(t);
 await h.req(null,'/library/quality',undefined,401);
 for(const who of ['support','traveler'])await h.req(who,'/library/quality',undefined,404,{'X-Role':'library_approver'});
 assert.deepEqual((await h.req('editor','/library/me')).roles,['library_editor']);
 await h.req('editor','/library/audit',undefined,403);
 await h.req('auditor','/library/quality',undefined,403);
 await h.req('editor','/library/quality?role=admin',undefined,404);
 await h.req('editor','/library/drafts', {...h.batch('forged'),roles:['library_approver']},400);
 await h.req('editor','/library/drafts',h.batch('invalid-content'),400,{'Content-Type':'text/plain'});
 h.removeRole('editor');await h.req('editor','/library/quality',undefined,404);
 h.disable('approver');await h.req('approver','/library/quality',undefined,401);
});
test('recommendation handoff and draft decision through real HTTP preserve independent approval',async t=>{
 const h=await setup(t),queue=await h.req('editor','/library/recommendations');
 const id=queue.items[0].observation.id;
 await h.req('approver','/library/recommendations',{publicId:id},403);
 const d=await h.req('editor','/library/recommendations',{publicId:id},201);
 assert.equal(d.status,'pending');assert.equal((await h.req('otherEditor','/library/drafts')).items.length,0);
 assert.equal((await h.req('approver','/library/drafts')).items.length,1);
 const approve={decision:'approve',reason:'source_verified'};
 await h.req('editor','/library/drafts/'+d.id+'/decision',approve,403);
 const r=await h.req('approver','/library/drafts/'+d.id+'/decision',approve);
 assert.equal(r.published,true);assert.equal((await h.req('editor','/library/quality')).totals.observations,2);
 const dual=await h.req('dual','/library/drafts',h.batch('dual'),201);
 await h.req('dual','/library/drafts/'+dual.id+'/decision',approve,403);
 assert.ok((await h.req('auditor','/library/audit')).items.some(x=>x.action==='approved'));
});
test('evidence, badges and images keep separate authorities end to end',async t=>{
 const h=await setup(t),dossierRef='dossier-'+randomUUID();
 const evidence={itemId:h.itemId,kind:'verified',scope:['identity'],occurredAt:'2027-01-03T00:00:00Z',basis:'official_source_checked',dossierRef};
 await h.req('editor','/library/evidence',evidence,403);
 const e=await h.req('evidenceEditor','/library/evidence',evidence,201);
 await h.req('evidenceApprover','/library/evidence/'+e.id+'/decision',{decision:'confirm',confirmDossierReviewed:true});
 const b=await h.req('editor','/library/badges',{itemId:h.itemId,kind:'verified',evidenceRef:e.id,reason:'source_checked'},201);
 await h.req('approver','/library/badges/'+b.id+'/decision',{decision:'approve',confirmEvidence:true});
 assert.equal((await h.req('editor','/library/quality')).totals.verified,1);
 await h.req('approver','/library/evidence/'+e.id+'/revoke',{},403);
 await h.req('evidenceApprover','/library/evidence/'+e.id+'/revoke',{});
 assert.equal((await h.req('editor','/library/quality')).totals.verified,0);
 const img=await h.req('imageEditor','/library/images',{itemId:h.itemId,grantId:'fixture-image',url:'https://photos.example.org/public/museum.jpg',sourceUrl:'https://photos.example.org/public/museum',attribution:'Synthetic photographer',dossierRef,quality:5,expiresAt:'2027-01-10T00:00:00Z'},201);
 await h.req('approver','/library/images/'+img.id+'/decision',{decision:'approve',confirmRights:true,confirmIdentity:true},403);
 await h.req('imageApprover','/library/images/'+img.id+'/decision',{decision:'approve',confirmRights:true,confirmIdentity:true});
 assert.equal((await h.req('editor','/library/quality')).totals.imageCovered,1);
});
test('exclusion and reinstatement via authenticated API do not delete source records',async t=>{
 const h=await setup(t),p=await h.req('editor','/library/exclusions',{itemId:h.itemId,reason:'safety_review',until:'2027-01-05T00:00:00Z'},201);
 await h.req('approver','/library/exclusions/'+p.id+'/decision',{decision:'approve',confirmScope:true});
 let r=await h.req('editor','/library/quality');assert.equal(r.totals.excluded,1);assert.equal(r.totals.observations,1);
 await h.req('editor','/library/exclusions/'+p.id+'/revoke',{},403);
 await h.req('approver','/library/exclusions/'+p.id+'/revoke',{});
 r=await h.req('editor','/library/quality');assert.equal(r.totals.excluded,0);assert.equal(r.totals.observations,1);
});
