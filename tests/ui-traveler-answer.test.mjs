import {answerModel,changeAnswer,saveAnswer} from '../mobile/scripts/traveler-answer-session.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import reader from '../mobile/ui/traveler-answer.cjs';

const draft={requestId:'a',revision:1,status:'projected',view:{lodging:[],days:[{id:'day-1',schedule:[{id:'e',title:'Museum',start:null}]}],notes:['one','two']},
 review:{conflicts:[],unresolved:[{code:'ENTRY_TIMING_UNRESOLVED'}]}};
test('unknown times remain visible and draftable, conflicts and question-only responses do not save',()=>{
 assert.equal(reader.canSave(draft),true);
 assert.equal(reader.canSave({...draft,review:{conflicts:[{code:'ENTRY_OVERLAP'}]}}),false);
 assert.equal(reader.canSave({...draft,view:{days:[],question:'Where?'}}),false);
 assert.equal(reader.canSave({status:'original_only'}),false);
 assert.equal(reader.explain(draft.view,draft.review.unresolved[0]),'التوقيت غير محسوم');
});
test('external links open only via HTTPS without credentials',()=>{
 for(const link of ['file:///x','javascript:void(0)','https://user:x@example.test/',null])assert.equal(reader.safeLink(link),null);
 assert.equal(reader.safeLink('https://example.test/source'),'https://example.test/source');
});
function lost(model){
 const posts=[];
 const api=reader.answerReader({generalPreview:{requestId:'a',read:async()=>draft},
  post:async path=>{posts.push(path);throw Object.assign(new Error('Lost'),{unverifiedReceipt:true})},
  get:async path=>path==='/me/trips'?{trips:[{requestId:'a',id:'b',revision:2}]}:model});
 return {posts,api};
}
test('a lost response recovers exactly the same saved answer without resending',async()=>{
 const saved={...draft,id:'b',revision:2};
 const {api,posts}=lost(saved);
 assert.deepEqual(await api.save(await api.read()),saved);
 assert.deepEqual(posts,['/itineraries/a/approve']);
 for(const diff of [{id:'c'},{requestId:'other'},{revision:3},{view:{...draft.view,notes:['two','one']}},{review:{conflicts:[]}}]){
  await assert.rejects(lost({...saved,...diff}).api.save(draft));
 }
});
test('Arabic trip cards retain the supplied date, time and zone without browser conversions',()=>{
 assert.deepEqual(reader.localStamp('2027-05-04T04:00+03:00'),{date:'4 مايو 2027',clock:'04:00 (UTC+03:00)'});
 assert.equal(reader.localStamp('2027-01-01T23:05:30-04:30').clock,'23:05:30 (UTC-04:30)');
 assert.equal(reader.localStamp('2027-01-01T00:01Z').clock,'00:01 (UTC)');
 assert.equal(reader.localStamp('09:15').clock,'09:15');
 assert.equal(reader.localText(null),'');
 assert.equal(reader.modeLabel('WALK'),'مشي');
 assert.equal(reader.modeLabel('flight'),'طيران');
 assert.equal(reader.modeLabel(null),'وسيلة التنقل غير محددة');
 assert.equal(reader.modeLabel('تلفريك'),'تلفريك');
});
test('coverage gaps are local dates; private identifiers never become warning labels',()=>{
 const explain=(code,id)=>reader.explain(draft.view,{code,id});
 assert.equal(explain('DAY_COVERAGE_UNRESOLVED','2027-05-06/2027-05-07'),'لم يرد برنامج لهذه الفترة · 6 مايو 2027 · 7 مايو 2027');
 assert.equal(explain('DAY_COVERAGE_UNRESOLVED','2027-05-06/2027-05-06'),'لم يرد برنامج لهذه الفترة · 6 مايو 2027');
 assert.equal(explain('APPOINTMENT_TRAVEL_CONFLICT','internal'),'وقت السفر يتعارض مع موعد ثابت');
});

test('owner host saves only the displayed projection with its own reviewed binding',async()=>{
 const binding={requestId:'a'},calls=[];
 const host={id:'a',recover:async()=>({requestId:'a',status:'completed',binding,receipt:{receiptId:'first'}}),
  trips:{save:async(...args)=>{calls.push(args);return {status:'saved',trip:{id:'b'},bookingExecuted:false}}}};
 const body={saveMode:'draft',baseRevision:1,acceptTentativeActivities:true};
 const result={travelerAnswer:draft,review:{canSaveDraft:true}};
 await assert.rejects(saveAnswer(host,body,null,result));
 await assert.rejects(saveAnswer(host,body,{...draft,revision:2},result));
 await assert.rejects(saveAnswer(host,{...body,owner:'other'},draft,result));
 await saveAnswer(host,body,structuredClone(draft),result);
 assert.deepEqual(calls,[[binding,'draft']]);
});
test('only an offered owner edit can consume a fresh matching server preview',async()=>{
 const current=answerModel({...draft,id:'b',revision:2,readiness:'draft',bookingExecuted:false,canApprove:false,
  archiveSha256:'internal',receiptId:'private',choices:[{id:'e',delta:15,proposedStart:720}]});
 assert.equal(Object.hasOwn(current,'archiveSha256'),false);
 assert.equal(Object.hasOwn(current,'receiptId'),false);
 const body={activityId:'e',delta:15,baseRevision:2};
 let calls=0;
 const trips={preview:async command=>{
  calls++;
  return {...command,tripId:'wrong',status:'visit_edit_preview',bookingExecuted:false,previewFingerprint:'digest'};
 },approve:()=>assert.fail('mismatched preview')};
 for(const extra of [{activityId:'protected'},{baseRevision:1},{delta:60},{proposedStart:600},{}]){
  await assert.rejects(changeAnswer(trips,current,'approve',{...body,...extra}),{status:409});
 }
 assert.equal(calls,1);
});

test('travel window notices identify the affected leg without changing save eligibility',()=>{
 const findings=[
  {code:'SELECTED_TRAVEL_WINDOW_REVIEW',id:'outbound'},
  {code:'SELECTED_TRAVEL_WINDOW_REVIEW',id:'return'},
  {code:'SELECTED_TRAVEL_RETURN_DATE_REVIEW',id:'return'}
 ];
 assert.deepEqual(findings.map(f=>reader.explain(draft.view,f)),[
  'راجع وقت الوصول إلى الوجهة','راجع وقت مغادرة الوجهة للعودة','تحقق من تاريخ الوصول عند العودة'
 ]);
 assert.equal(reader.explain(draft.view,{code:'SELECTED_TRAVEL_WINDOW_REVIEW',id:'internal'}),'راجع وقت الرحلة مع فترة سفرك');
 for(const finding of findings){
  assert.equal(reader.canSave({...draft,review:{conflicts:[],unresolved:[finding]}}),true);
  assert.equal(reader.canSave({...draft,review:{conflicts:[finding],unresolved:[]}}),false);
 }
});
