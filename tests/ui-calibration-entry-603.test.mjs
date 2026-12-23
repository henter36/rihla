import test from 'node:test';
import assert from 'node:assert/strict';
import {openTravelerTest} from '../mobile/ui/traveler-test-session.cjs';
import {createApiSource} from '../mobile/ui/api-source.cjs';
import {REQUEST} from '../mobile/ui/traveler-calibration.cjs';

import {calibrationOutcome} from '../mobile/ui/calibration-outcome.cjs';

const input={requestId:REQUEST,origin:'الرياض',destination:'مدريد وإشبيلية',
 startDate:'2027-01-22',endDate:'2027-01-25',travelers:{adults:2,children:0},
 activityPreferences:{interests:[]},planning:{zone:'Europe/Madrid'},consent:true,
 fixedAppointments:[{date:'2027-01-23',start:900,duration:60,title:'موعد محمي — معايرة',place:'متحف برادو'}]};
const job='/itineraries/jobs/'+REQUEST;
function fixture(change={},id=REQUEST){
 const base='http://127.0.0.1:8788',token='rihla-fixture-'+'a'.repeat(64);
 const health={mode:'whole-reference-operator-pilot',providerResponses:'operator-pilot-test',fixture:true,
  openaiConfigured:false,mapsConfigured:false,bookingChanges:false,database:'temporary_sqlite',
  generationStrategy:'reference_model',referenceWholeJourneyVersion:2,referenceVisitEditVersion:1,...change};
 const calls=[];
 const host={location:{origin:base},takeTravelerSession(){calls.push('session');return token},
  async fetch(url,init){
   const path=new URL(url).pathname;
   calls.push((init.method??'GET')+' '+path);
   assert.equal(init.redirect,'error');
   if(path==='/health')return Response.json(health);
   assert.equal(init.headers.Authorization,'Bearer '+token);
   if(path==='/me/trips')return Response.json({trips:[]});
   if(path==='/itineraries/request-id')return Response.json({requestId:id});
   if(path===job)return Response.json({error:'NOT_FOUND'},{status:404});
   assert.equal(path,'/itineraries/jobs');
   const sent={...input};
   delete sent.activityPreferences;
   assert.deepEqual(JSON.parse(init.body),sent);
   return Response.json({requestId:REQUEST,status:'running'},{status:202});
  }};
 return {host,calls};
}
test('traveler calibration is explicit, offline, authenticated and bound to the new request',async()=>{
 for(const change of [{openaiConfigured:true},{providerResponses:'operator-pilot'},{database:'persistent_sqlite'},{fixture:false}]){
  const {host,calls}=fixture(change);
  await assert.rejects(openTravelerTest(host,createApiSource,true),/Unexpected test host/);
  assert.deepEqual(calls,['GET /health']);
 }
 await assert.rejects(openTravelerTest(fixture().host,createApiSource),/Unexpected test host/);
 await assert.rejects(openTravelerTest(fixture({},'another').host,createApiSource,true),/Unexpected calibration case/);
});
test('one session, only the pinned case, authenticated GET before sending',async()=>{
 const {host,calls}=fixture();
 const client=await openTravelerTest(host,createApiSource,true);
 assert.match(client.calibrationLabel,/معايرة/);
 for(const change of [{requestId:'other'},{planning:{}},{fixedAppointments:[]},{consent:false},
  {planning:{zone:'Europe/Madrid',basePlace:'example'}},{startDate:'2026-12-22'}]){
  await assert.rejects(client.acceptWholeJob({...input,...change}),{code:'OPERATOR_CASE_NOT_SENT'});
 }
 await client.acceptWholeJob(input);
 assert.deepEqual(calls,['GET /health','session','GET /me/trips','GET /itineraries/request-id','GET '+job,'POST /itineraries/jobs']);
});

test('persistent CAL-03 requires an explicit matching build before issuing a session',async()=>{
 const injected={liveCalibrationRun:'MAD-SEV-CAL-03-20270122',database:'persistent_sqlite'};
 const paid={...injected,providerResponses:'operator-pilot',openaiConfigured:true};
 for(const [mode,health] of [['live',injected],['rehearsal',paid],[true,paid],[true,injected],
  ['live',{...paid,liveCalibrationRun:'other'}],['live',{...paid,openaiConfigured:false}],
  ['live',{...paid,database:'temporary_sqlite'}],['rehearsal',{}],['unknown',injected]]){
  const {host,calls}=fixture(health);
  await assert.rejects(openTravelerTest(host,createApiSource,mode),/Unexpected test host/);
  assert.deepEqual(calls,['GET /health']);
 }
 for(const [mode,health,warning] of [['live',paid,/مدفوع/],['rehearsal',injected,/محاكاة/]]){
  const {host,calls}=fixture(health);
  const api=await openTravelerTest(host,createApiSource,mode);
  assert.match(api.chargeNotice,warning);
  assert.deepEqual(calls,['GET /health','session','GET /me/trips','GET /itineraries/request-id']);
 }
});
test('only allowlisted read-only review details, no provider error text',()=>{
 const review={reason:'fixed_changed',message:'secret',days:[{date:'2027-01-23',visits:[{start:930,title:'برادو'},null,{start:-1,title:'secret'}]}]};
 const job={status:'unavailable',review};
 const result=calibrationOutcome(job);
 assert.match(result.question,/15:00/);
 assert.match(result.reviewText,/الموعد المحمي · متحف برادو · السبت 23 يناير · من 15:00 إلى 16:00/);
 assert.match(result.reviewText,/غير معتمد · 15:30 · برادو/);
 assert.doesNotMatch(JSON.stringify(result),/secret/);
 assert.equal(calibrationOutcome({...job,status:'running'}),null);
 assert.equal(calibrationOutcome({...job,review:{reason:'constructor'}}),null);
 assert.match(calibrationOutcome({...job,review:{reason:'missing_leg'}}).question,/انتقال/);
 assert.match(calibrationOutcome({status:'unknown_outcome',review:{reason:'timeout'}}).title,/مهلة/);
});

test('expired CAL-03 permits authenticated reads only, including on a job miss',async()=>{
 const readOnly={liveCalibrationRun:'MAD-SEV-CAL-03-20270122',database:'persistent_sqlite',
  calibrationReadOnly:true,openaiConfigured:false};
 for(const mode of ['live','rehearsal']){
  const health={...readOnly,providerResponses:mode==='live'?'operator-pilot':'operator-pilot-test'};
  const {host,calls}=fixture(health);
  const api=await openTravelerTest(host,createApiSource,mode);
  assert.match(api.calibrationBanner,/قراءة فقط/);
  assert.equal(api.visitEdit,null);
  await assert.rejects(api.acceptWholeJob(input),{status:403});
  for(const method of ['post','put','delete'])await assert.rejects(api[method]('/me/trips',{}),{status:403});
  assert.deepEqual(calls,['GET /health','session','GET /me/trips','GET /itineraries/request-id','GET '+job]);
  await assert.rejects(openTravelerTest(fixture({...health,openaiConfigured:true}).host,createApiSource,mode),/Unexpected test host/);
 }
 const outcome=calibrationOutcome({status:'unavailable',review:{reason:'expired_approval',days:[]}});
 assert.match(outcome.title,/انتهت صلاحية الحفظ/);
});

test('CAL-03 keeps review day order and supplied durations without inferring missing legs',()=>{
 const days=[
  {date:'2027-01-22',visits:[]},
  {date:'2027-01-23',visits:[{title:'برادو',start:900,durationMinutes:60}]},
  {date:'2027-01-24',visits:[{title:'إشبيلية',start:630,durationMinutes:null}]},
  {date:'2027-01-25',visits:[]}
 ];
 const view=calibrationOutcome({status:'unavailable',review:{reason:'missing_leg',days}});
 assert.match(view.reviewText,/الجمعة 22 يناير.*السبت 23 يناير.*15:00 · برادو · 60 دقيقة.*الأحد 24 يناير.*10:30 · إشبيلية · المدة غير متاحة.*الاثنين 25 يناير/s);
 assert.doesNotMatch(view.reviewText,/2027-|غير معتمد|الموعد المحمي/);
 assert.match(view.question,/توقف وسيط/);
 assert.match(view.question,/استرجع الطلب السابق دون بحث جديد/);
 assert.match(view.question,/للقراءة فقط ولا يمكن حفظه/);
 assert.match(view.question,/النتيجة المسجّلة نفسها، وليس لتصحيحها/);
 assert.doesNotMatch(view.question,/بعد تصحيح بيانات الانتقال/);
 assert.equal(view.canSave,undefined);
});

test('CAL-03 retains the first document without issuing another credential or swallowing job reads',async()=>{
 const {bindSession}=await import('../mobile/scripts/launch-traveler-calibration.mjs');
 const base='http://127.0.0.1:8788',frame={url:()=>base+'/'};
 let route,take;
 const page={mainFrame:()=>frame,context:()=>({route:(_,fn)=>{route=fn}}),
  exposeBinding:(_,fn)=>{take=fn}};
 await bindSession(page,base,{accounts:[{token:'local-only'}]});
 const send=(url,nav=true,method='GET',owner=frame)=>route({
  request:()=>({url:()=>url,isNavigationRequest:()=>nav,method:()=>method,frame:()=>owner}),
  continue:()=>200,abort:()=>403,fulfill:reply=>reply.status
 });
 assert.equal(send(base+'/'),200);
 assert.throws(()=>take({frame:{}}),/unavailable/);
 assert.equal(take({frame}),'local-only');
 assert.equal(send(base+'/'),204);
 assert.equal(send(base+job,false),200);
 assert.equal(send(base+'/',false),200);
 assert.equal(send(base+'/',true,'POST'),200);
 assert.equal(send(base+'/',true,'GET',{}),200);
 assert.equal(send('https://example.invalid/'),403);
 assert.throws(()=>take({frame}),/unavailable/);
});

test('CAL-03 separates the protected time even when the proposal omits Prado',()=>{
 const review={reason:'fixed_changed',days:[{date:'2027-01-23',visits:[
  {title:'زيارة أخرى',start:900,durationMinutes:5}
 ]}]};
 const before=structuredClone(review);
 const view=calibrationOutcome({status:'unavailable',review});
 assert.match(view.question,/لم يحافظ المقترح على الموعد المحمي/);
 assert.match(view.reviewText,/الموعد المحمي · متحف برادو.*غير معتمد · 15:00 · زيارة أخرى · 5 دقائق/s);
 assert.equal(view.reviewText.match(/برادو/g).length,1);
 assert.deepEqual(review,before);
 assert.equal(calibrationOutcome({status:'unavailable',review:{...review,days:[]}}).reviewText,null);
});
