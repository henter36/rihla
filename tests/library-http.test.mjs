import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createLibraryFixture} from '../server/library-fixture.mjs';
async function setup(t,options){
 const f=createLibraryFixture(options);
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

test('catalog filters, pagination and role scope include excluded licensed items without granting publication',async t=>{
 const h=await setup(t);
 const draft=await h.req('editor','/library/drafts',h.batch('other'),201);
 await h.req('approver','/library/drafts/'+draft.id+'/decision',{decision:'approve',reason:'source_verified'});
 const first=await h.req('editor','/library/catalog',{limit:1});
 assert.equal(first.total,2);assert.equal(first.items.length,1);assert.equal(first.nextOffset,1);
 const second=await h.req('editor','/library/catalog',{offset:1,limit:1});assert.equal(second.nextOffset,null);assert.notEqual(first.items[0].id,second.items[0].id);
 assert.equal((await h.req('imageEditor','/library/catalog',{query:'MUSEUM',kind:'venue'})).items[0].id,h.itemId);
 await h.req('auditor','/library/catalog',{},403);
 await h.req('support','/library/catalog',{},404);
 await h.req('editor','/library/catalog',{limit:101},400);
 const e=await h.req('editor','/library/exclusions',{itemId:h.itemId,reason:'safety_review',until:'2027-01-05T00:00:00Z'},201);
 await h.req('approver','/library/exclusions/'+e.id+'/decision',{decision:'approve',confirmScope:true});
 const excluded=await h.req('editor','/library/catalog',{status:'excluded'});
 assert.equal(excluded.items.length,1);assert.equal(excluded.items[0].id,h.itemId);assert.equal(excluded.availabilityConfirmed,false);
 assert.equal((await h.req('editor','/library/catalog',{status:'eligible'})).total,1);
});
test('local admin assets are isolated, no credentials in markup and no unsafe DOM or persistent token storage',async t=>{
 const h=await setup(t),base='http://127.0.0.1:'+h.server.address().port;
 for(const path of ['/library-admin/','/library-admin/library.css','/library-admin/library.mjs','/library-admin/library-forms.mjs']){
  const r=await fetch(base+path);assert.equal(r.status,200);
  assert.equal(r.headers.get('cache-control'),'no-store');assert.match(r.headers.get('content-security-policy'),/default-src 'none'/);
  const content=await r.text();assert.ok(!content.includes(h.accounts.editor.token));assert.ok(!/innerHTML|localStorage|sessionStorage/.test(content));
  if(path.endsWith('.mjs'))assert.doesNotThrow(()=>execFileSync(process.execPath,['--check',fileURLToPath(new URL('../admin/'+path.split('/').at(-1),import.meta.url))]));
  if(path.endsWith('/'))assert.match(content,/dir="rtl"/);
 }
 const r=await fetch(base+'/library-admin/../library/catalog');assert.notEqual(r.status,200);
});

test('picker endpoints expose only live permitted options and confirmed scoped evidence',async t=>{
 const h=await setup(t);
 const sources=await h.req('editor','/library/sources');
 assert.deepEqual(sources.items.map(x=>x.id),['fixture']);
 assert.ok(!JSON.stringify(sources).includes('permissionBasis'));
 await h.req('imageEditor','/library/sources',undefined,403);
 const grants=await h.req('imageEditor','/library/imagegrants');
 assert.deepEqual(grants.items.map(x=>x.id),['fixture-image']);
 await h.req('editor','/library/imagegrants',undefined,403);
 const dossierRef='dossier-'+randomUUID();
 const data={itemId:h.itemId,kind:'verified',scope:['identity'],occurredAt:'2027-01-03T00:00:00Z',basis:'official_source_checked',dossierRef};
 const e=await h.req('evidenceEditor','/library/evidence',data,201);
 const filter={itemId:h.itemId,kind:'verified'};
 assert.deepEqual((await h.req('editor','/library/evidenceoptions',filter)).items,[]);
 await h.req('evidenceApprover','/library/evidence/'+e.id+'/decision',{decision:'confirm',confirmDossierReviewed:true});
 const options=await h.req('editor','/library/evidenceoptions',filter);
 assert.deepEqual(options.items.map(x=>x.id),[e.id]);
 assert.ok(!JSON.stringify(options).includes(dossierRef));assert.ok(!JSON.stringify(options).includes(h.accounts.evidenceEditor.id));
 assert.deepEqual((await h.req('editor','/library/evidenceoptions',{...filter,kind:'team_visited'})).items,[]);
 await h.req('imageEditor','/library/evidenceoptions',filter,403);
 await h.req('evidenceApprover','/library/evidence/'+e.id+'/revoke',{});
 assert.deepEqual((await h.req('editor','/library/evidenceoptions',filter)).items,[]);
});

test('authenticated priority report re-evaluates candidates after staging and approval',async t=>{
 const h=await setup(t);
 await h.req('support','/library/priorities',undefined,404);
 await h.req('imageEditor','/library/priorities',undefined,403);
 const a=await h.req('editor','/library/priorities');
 assert.equal(a.items.length,1);assert.equal(a.items[0].action,'prepare_new_draft');assert.equal(a.items[0].canApprove,false);
 const d=await h.req('editor','/library/recommendations',{publicId:a.items[0].id},201);
 assert.equal((await h.req('editor','/library/priorities')).items[0].action,'review_pending_draft');
 await h.req('approver','/library/drafts/'+d.id+'/decision',{decision:'approve',reason:'source_verified'});
 const b=await h.req('editor','/library/priorities');assert.equal(b.items[0].action,'recheck_observation');assert.equal(b.items[0].canStage,false);
});

function streamingRequest(h,who,path){
 let request;
 const result=new Promise((resolve,reject)=>{
  request=http.request({host:'127.0.0.1',port:h.server.address().port,path,method:'POST',headers:{Authorization:'Bearer '+h.accounts[who].token,'Content-Type':'application/json'}},res=>{
   const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,data:JSON.parse(Buffer.concat(chunks).toString())}));res.on('error',reject);
  });
  request.on('error',reject);
 });
 result.catch(()=>{});
 return {request,result};
}
test('administrative request rejects cross-site authority, oversized and invalid UTF-8 bodies',async t=>{
 const h=await setup(t);
 await h.req('editor','/library/quality',undefined,403,{'Sec-Fetch-Site':'cross-site'});
 await h.req('editor','/library/quality',undefined,403,{'Sec-Fetch-Site':'same-site'});
 await h.req('editor','/library/quality',undefined,401,{Authorization:'Bearer invalid'});
 const base='http://127.0.0.1:'+h.server.address().port;
 const headers={Authorization:'Bearer '+h.accounts.editor.token,'Content-Type':'application/json'};
 const large=await fetch(base+'/library/drafts',{method:'POST',headers,body:' '.repeat(65537)});
 assert.equal(large.status,413);assert.equal((await large.json()).error,'LIBRARY_BODY_TOO_LARGE');
 const invalid=await fetch(base+'/library/drafts',{method:'POST',headers,body:Buffer.from([0x7b,0xff,0x7d])});
 assert.equal(invalid.status,400);await invalid.json();
 const compressed=await fetch(base+'/library/drafts',{method:'POST',headers:{...headers,'Content-Encoding':'gzip'},body:'{}'});
 assert.equal(compressed.status,400);await compressed.json();
 assert.equal((await h.req('editor','/library/drafts')).items.length,0);
});
test('absolute deadline and active body limit fail closed; no pending write remains',async t=>{
 const h=await setup(t,{bodyTimeoutMs:500,maxActiveBodies:1});
 const started=once(h.server,'request'),first=streamingRequest(h,'editor','/library/drafts');
 first.request.write('{');await started;
 try{
  const rejected=await h.req('editor','/library/drafts',h.batch('busy'),429);
  assert.equal(rejected.error,'LIBRARY_BODY_BUSY');
  const timed=await first.result;assert.equal(timed.status,408);assert.equal(timed.data.error,'LIBRARY_BODY_TIMEOUT');
 }finally{first.request.destroy()}
 assert.equal((await h.req('editor','/library/drafts')).items.length,0);
 const accepted=await h.req('editor','/library/drafts',h.batch('after-timeout'),201);assert.equal(accepted.status,'pending');
});
test('session disabled while request body is streaming cannot stage a draft',async t=>{
 const h=await setup(t,{bodyTimeoutMs:3000});
 const started=once(h.server,'request'),stream=streamingRequest(h,'editor','/library/drafts');
 const raw=JSON.stringify(h.batch('revoked-during-request'));
 stream.request.write(raw.slice(0,1));await started;
 h.disable('editor');stream.request.end(raw.slice(1));
 try{const r=await stream.result;assert.equal(r.status,401)}finally{stream.request.destroy()}
 assert.equal((await h.req('approver','/library/drafts')).items.length,0);
});

test('bulk intake stages independent drafts atomically and never publishes or duplicates',async t=>{
 const h=await setup(t),raw={version:1,venues:[...h.batch('bulk-a').venues,...h.batch('bulk-b').venues],sessions:[]};
 await h.req('approver','/library/batches',raw,403);
 const first=await h.req('editor','/library/batches',raw,201);
 assert.equal(first.submitted,2);assert.equal(first.staged,2);assert.equal(first.published,false);
 assert.equal((await h.req('editor','/library/catalog',{})).total,1);
 const second=await h.req('otherEditor','/library/batches',raw,201);
 assert.equal(second.alreadyPending,2);assert.equal(second.staged,0);assert.ok(second.items.every(x=>x.id===undefined));
 const invalid={...raw,venues:[...h.batch('bulk-c').venues,{...h.batch('bulk-d').venues[0],sourceUrl:'https://unlicensed.example.net/culture/bulk-d'}]};
 await h.req('editor','/library/batches',invalid,409);
 assert.equal((await h.req('approver','/library/drafts')).items.length,2);
 await h.req('approver','/library/drafts/'+first.items[0].id+'/decision',{decision:'approve',reason:'source_verified'});
 assert.equal((await h.req('editor','/library/catalog',{})).total,2);
 assert.equal((await h.req('approver','/library/drafts')).items.length,1);
 await h.req('editor','/library/batches',{...raw,venues:Array.from({length:51},(_,i)=>h.batch('excess-'+i).venues[0])},400);
});

test('partner product match HTTP requires independent approval and has no private trip fields',async t=>{
 const h=await setup(t);
 const data={itemId:h.itemId,partnerId:'synthetic',productRef:'product-a',dossierRef:'dossier-'+randomUUID()};
 await h.req('support','/library/partnermatches',undefined,404);
 await h.req('approver','/library/partnermatches',data,403);
 await h.req('editor','/library/partnermatches',{...data,tripId:'private'},400);
 const pending=await h.req('dual','/library/partnermatches',data,201);
 assert.equal(pending.published,false);
 assert.deepEqual((await h.req('otherEditor','/library/partnermatches')).items,[]);
 const decide={decision:'approve',confirmMatch:true};
 await h.req('dual','/library/partnermatches/'+pending.id+'/decision',decide,403);
 assert.equal((await h.req('approver','/library/partnermatches/'+pending.id+'/decision',decide)).published,true);
 const approved=(await h.req('auditor','/library/partnermatches')).items[0];
 assert.equal(approved.status,'approved');assert.equal(approved.matchedBy,h.accounts.dual.id);assert.equal(approved.approvedBy,h.accounts.approver.id);
 assert.ok(!Object.hasOwn(approved,'tripId'));
 await h.req('editor','/library/partnermatches/'+pending.id+'/revoke',{},403);
 await h.req('approver','/library/partnermatches/'+pending.id+'/revoke',{});
 assert.deepEqual((await h.req('auditor','/library/partnermatches')).items,[]);
});
