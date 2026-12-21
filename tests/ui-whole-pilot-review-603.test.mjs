import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startReviewWeb} from '../mobile/scripts/whole-pilot-review-web.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {PATH,REQUEST,reviewView,readReview,reviewErrorMessage,localOrigin} from '../mobile/ui/whole-pilot-review-client.cjs';
import {journeyRows} from '../mobile/ui/whole-journey.cjs';

// Use the existing V2 example. The UI branch need not copy or wait on the
// contract branch to exercise its adopted read-only envelope.
const {draft}=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const candidate=structuredClone(draft.journey);
const dailyLegAudit=candidate.referencePlan.days.map((day,index)=>{
 const excluded=index===1;
 return {dayId:day.id,claimed:day.legs.length,projected:excluded?0:day.legs.length,excluded:excluded?day.legs.length:0,
  unmatchedProjected:0,legs:day.legs.map((leg,claimIndex)=>({legId:leg.id,claimIndex,retained:!excluded,
   exclusion:excluded?'UNVERIFIED_EVENT_ENDPOINT':null,diagnostics:[]}))};
});
candidate.referencePlan.days[1].legs=[];
const structured={kind:'whole_pilot_review_only',requestId:REQUEST,recordedTransport:'injected_test',recordedModel:'gpt-6.2-sol',
 reportedModel:null,recordedSearchObserved:false,providerExecutionVerified:false,independentReview:'pending',
 recordedResult:'review_needed',currentResult:'review_needed',resultMatches:true,projectionMatches:true,metricsMatch:true,
 candidateDisplay:'structured',candidate,issues:[{code:'WHOLE_DAILY_EVENT_REVIEW',dayId:null,subjectId:null}],
 pending:[{code:'LEG_MISSING',dayId:'d2',subjectId:null}],dailyLegAudit,eligibleForSave:false,bookingExecuted:false,providerCalls:0};
const diagnosticsOnly={...structured,candidateDisplay:'diagnostics_only',candidate:null};
const code='rihla-fixture-'+'a'.repeat(64);
const origin='http://127.0.0.1:8789';
const copy=()=>structuredClone(structured);

test('review-only model, schedule and journey options appear without links, save language or identity',()=>{
 const v=reviewView(structured);
 assert.equal(v.synthetic,true);
 assert.equal(v.recordedModel,'gpt-6.2-sol');
 assert.equal(v.reportedModel,'غير مذكور في السجل');
 assert.equal(v.program.view.summary,null);
 assert.equal(v.program.view.days.length,4);
 assert.match(v.notice,/غير قابل للحفظ/);
 assert.equal(v.program.journey,structured.candidate);
 const visits=v.program.view.days.flatMap(d=>d.items).filter(i=>i.type==='visit');
 assert.ok(visits.length>0);
 assert.ok(visits.every(v=>v.source===null&&v.map===null));
 const rows=JSON.stringify(v.program.view.days.flatMap(day=>journeyRows(v.program.journey,day.id)));
 assert.match(rows,/طيران/);
 assert.match(rows,/مبيت مدريد أ/);
 assert.match(rows,/ترشيح النموذج/);
 assert.match(rows,/بديل · طيران/);
 assert.equal(Object.hasOwn(v,'tripId'),false);
 assert.equal(Object.hasOwn(v,'revision'),false);
});
test('diagnostics only retain counts and exclusions, including duplicate leg identities by ordinal',()=>{
 const raw=structuredClone(diagnosticsOnly);
 raw.dailyLegAudit[1].legs[1].legId=raw.dailyLegAudit[1].legs[0].legId;
 const v=reviewView(raw);
 assert.equal(v.program,null);
 assert.equal(v.structured,false);
 const day=v.audit[1];
 assert.deepEqual([day.claimed,day.projected,day.excluded,day.unmatched],[2,0,2,0]);
 assert.deepEqual(day.legs.map(l=>l.number),[1,2]);
 assert.ok(day.legs.every(l=>l.reason.includes('فعالية غير مؤكدة')));
 assert.deepEqual(v.pending.map(({day,text})=>({day,text})),[{day:2,text:'وصلة انتقال مفقودة'}]);
});
test('diagnostic keys preserve duplicate occurrences and distinct codes, days and subjects across reordering',()=>{
 const raw=structuredClone(diagnosticsOnly);
 const first={code:'UNRECOGNIZED_A',dayId:'d1',subjectId:'visit-a'};
 const sameText={...first,code:'UNRECOGNIZED_B'};
 const otherDay={...first,dayId:'d2'};
 const otherSubject={...first,subjectId:'visit-b'};
 raw.issues=[first,sameText,{...first},otherDay,otherSubject];
 raw.pending=[first,{...first}];
 raw.dailyLegAudit[1].legs[0].diagnostics=[first.code,sameText.code,first.code];
 const before=reviewView(raw);
 assert.equal(before.issues.length,5);
 assert.equal(new Set(before.issues.map(d=>d.key)).size,5);
 assert.equal(new Set(before.issues.map(d=>d.text)).size,1);
 assert.equal(new Set(before.pending.map(d=>d.key)).size,2);
 const beforeNotes=before.audit[1].legs[0].diagnostics;
 assert.equal(new Set(beforeNotes.map(d=>d.key)).size,3);
 assert.equal(new Set(beforeNotes.map(d=>d.text)).size,1);
 raw.issues=[otherDay,otherSubject,first,{...first},sameText];
 raw.dailyLegAudit[1].legs[0].diagnostics=[sameText.code,first.code,first.code];
 const after=reviewView(raw);
 assert.deepEqual(after.issues.map(d=>d.key),[3,4,0,2,1].map(i=>before.issues[i].key));
 assert.deepEqual(after.audit[1].legs[0].diagnostics.map(d=>d.key),[1,0,2].map(i=>beforeNotes[i].key));
 assert.deepEqual(after.pending,before.pending);
});
test('changed current verdict is not proof of a saveable draft or independent provider execution',()=>{
 const raw={...structured,currentResult:'conditional_draft',resultMatches:false,projectionMatches:false,
  recordedTransport:'configured_provider',reportedModel:'gpt-6.2-sol',recordedSearchObserved:true};
 const v=reviewView(raw);
 assert.equal(v.changed,true);
 assert.equal(v.mismatch,true);
 assert.equal(v.synthetic,false);
 assert.match(v.notice,/غير قابل للحفظ/);
 assert.deepEqual(v.comparisons.map(c=>c.matches),[false,false,true]);
});
test('a structurally unusable candidate does not hide valid diagnostics or create a trip',()=>{
 const raw=copy();
 raw.candidate.dayBindings=[];
 const v=reviewView(raw);
 assert.equal(v.structured,true);
 assert.equal(v.program,null);
 assert.equal(v.audit[1].excluded,2);
});
test('rejects an unapproved identity, save flags, leaked outer fields, conflicting counts or outcome',()=>{
 const bad=[
  {requestId:'other'},{eligibleForSave:true},{bookingExecuted:true},{providerCalls:1},
  {providerExecutionVerified:true},{currentResult:'conditional_draft'},{tripId:'not-a-trip'},
  {candidateDisplay:'diagnostics_only'},{candidate:null},
  {dailyLegAudit:[{...structured.dailyLegAudit[0],claimed:9}]},
 ];
 for(const change of bad)assert.throws(()=>reviewView({...structured,...change}));
});
test('only the dedicated loopback origin and current token reach the fixed GET; no redirect or cookies',async()=>{
 let reads=0;
 const fetcher=async(url,init)=>{
  reads++;
  assert.equal(url,origin+PATH);
  assert.equal(init.method,'GET');
  assert.equal(init.headers.Authorization,'Bearer '+code);
  assert.equal(init.redirect,'error');
  assert.equal(init.mode,'same-origin');
  assert.equal(init.credentials,'omit');
  assert.equal(init.cache,'no-store');
  assert.equal(Object.hasOwn(init,'body'),false);
  return {ok:true,json:async()=>diagnosticsOnly};
 };
 for(const host of ['https://127.0.0.1:8789',origin.replace('127.0.0.1','localhost'),origin.replace(':8789',':65536'),'https://example.test',origin+'/path']){
  assert.equal(localOrigin(host),false);
  await assert.rejects(readReview({origin:host,token:code,fetcher}));
 }
 await assert.rejects(readReview({origin,token:'bad',fetcher}));
 assert.equal(reads,0);
 assert.equal((await readReview({origin,token:code,fetcher})).program,null);
 assert.equal(reads,1);
});
test('actual HTTP read on loopback accepts the contract example and refuses redirects without retry',async t=>{
 let reads=0,redirected=0;
 const server=createServer((req,res)=>{
  if(req.url!==PATH){redirected++;res.writeHead(404);res.end();return}
  reads++;
  assert.equal(req.method,'GET');
  assert.equal(req.headers.authorization,'Bearer '+code);
  if(reads===2){res.writeHead(302,{Location:'/unexpected'});res.end();return}
  res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
  res.end(JSON.stringify(structured));
 });
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const v=await readReview({origin:base,token:code});
 assert.equal(v.program.view.days.length,4);
 await assert.rejects(readReview({origin:base,token:code}));
 assert.equal(reads,2);
 assert.equal(redirected,0);
});
test('dedicated screen has no general source or save route, and never automatically reads on mount',()=>{
 const screen=readFileSync(new URL('../mobile/ui/WholePilotReviewSession.js',import.meta.url),'utf8');
 assert.doesNotMatch(screen,/\/itineraries\/|\/trips\/|\.post\(|localStorage|sessionStorage|saveDevSession|احفظ للتخطيط/);
 assert.match(screen,/onPress=\{read\}/);
 assert.match(screen,/setCode\(''\)/);
 assert.match(screen,/reviewOnly\/>/);
 assert.match(screen,/لا يصبح قابلاً للحفظ/);
 assert.match(screen,/key=\{item.key\}/);
 assert.match(screen,/key=\{note.key\}>\{note.text\}/);
 assert.doesNotMatch(screen,/key=\{i\}/);
});

test('isolated same-origin export serves static UI, forwards only the fixed authenticated local GET',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-review-web-'));
 writeFileSync(join(dir,'index.html'),'<html>Review only</html>');
 const calls=[];
 const backend=createServer((req,res)=>{
  calls.push([req.method,req.url,req.headers.authorization===('Bearer '+code)]);
  res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
  res.end(JSON.stringify(diagnosticsOnly));
 });
 backend.listen(0,'127.0.0.1');
 await once(backend,'listening');
 t.after(()=>new Promise(resolve=>{backend.close(resolve);backend.closeAllConnections()}));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const url='http://127.0.0.1:'+backend.address().port+PATH;
 await assert.rejects(startReviewWeb(dir,'https://example.test'+PATH));
 await assert.rejects(startReviewWeb(dir,url+'?extra=1'));
 const web=await startReviewWeb(dir,url);
 t.after(web.close);
 const page=await fetch(web.origin);
 assert.equal(await page.text(),'<html>Review only</html>');
 assert.equal(page.headers.get('cache-control'),'no-store');
 const headers={Authorization:'Bearer '+code};
 for(const [path,method] of [[PATH,'POST'],['/trips','GET'],[PATH+'?retry=1','GET']]){
  assert.equal((await fetch(web.origin+path,{method,headers})).status,404);
 }
 assert.equal(calls.length,0);
 const v=await readReview({origin:web.origin,token:code});
 assert.equal(v.program,null);
 assert.deepEqual(calls,[['GET',PATH,true]]);
});

test('review failures explain the next step without reading error bodies or retrying',async()=>{
 const cases=[
  [401,/الجلسة غير صالحة/],
  [404,/مسار المراجعة/],
  [409,/ملفّي السجل/],
  [503,/خادم المراجعة المحلي/],
  [500,/تعذّر عرض نتيجة المراجعة/]
 ];
 for(const [status,pattern] of cases){
  let reads=0,bodies=0;
  const fetcher=async()=>{
   reads++;
   return {ok:false,status,json(){bodies++;return {error:code}}};
  };
  await assert.rejects(readReview({origin,token:code,fetcher}),error=>{
   const message=reviewErrorMessage(error);
   assert.match(message,pattern);
   assert.ok(!message.includes(code));
   return true;
  });
  assert.deepEqual([reads,bodies],[1,0]);
 }
 assert.ok(!reviewErrorMessage(new Error(code)).includes(code));
 assert.match(reviewErrorMessage(null,true),/انتهت مهلة القراءة/);
});
