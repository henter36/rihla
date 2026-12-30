import test from 'node:test';
import assert from 'node:assert/strict';
import {durationLabel,previewMessage} from '../mobile/ui/answer-feedback.cjs';
import {openGeneralWebSource} from '../mobile/ui/general-host.cjs';
import {optionEdit,previewReason,previewFailure} from '../mobile/scripts/traveler-answer-session.mjs';

test('only flight minutes are grouped into Arabic hours and minutes',()=>{
 for(const [value,label] of [[null,'المدة غير محددة'],[45,'45 دقيقة'],[60,'ساعة واحدة'],[120,'ساعتان'],[182,'3 ساعات ودقيقتان'],[360,'6 ساعات'],[665,'11 ساعة و5 دقائق']]){
  assert.equal(durationLabel(value,'طيران'),label);
 }
 assert.equal(durationLabel(120,'قطار'),'120 دقيقة');
});
test('a confirmed preview conflict identifies only visible same-day local overlaps',()=>{
 const activity={id:'visit',start:'10:10',end:'10:20',title:'Original'};
 const fixed={id:'fixed',start:'10:00',end:'11:00',title:'[المتحف](https://example.test)'};
 const idea={id:'idea',start:'10:15',end:'10:45'};
 const view={days:[{schedule:[activity,fixed],optionalIdeas:[idea]}]};
 const reason=()=>previewMessage({editReason:'REFERENCE_EDIT_WINDOW_CONFLICT'},'replace_activity',view,'visit','idea');
 assert.match(reason(),/«المتحف» من 10:00 إلى 11:00/);
 assert.doesNotMatch(reason(),/https|Original/);
 for(const start of ['11:00',null,'2027-05-05T10:15+02:00']){
  Object.assign(idea,{start,end:'11:45'});
  assert.doesNotMatch(reason(),/المتحف|Original/);
 }
});
test('only known preview reasons survive HTTP 409 without leaking text or retrying',async()=>{
 let reason,calls=0;
 const source=await openGeneralWebSource({location:{origin:'http://127.0.0.1:8000'},fetch:async url=>{
  if(url.endsWith('/sessions')){
   return {ok:true,json:()=>({mode:'rehearsal',networkExecuted:false,dispatchApproved:false,requestId:'a',runId:'b'})};
  }
  calls++;
  return {ok:false,status:409,json:()=>{
   if(!reason){throw new Error('private')}
   return {error:reason};
  }};
 }});
 for(const [code,expected] of [['REFERENCE_EDIT_STALE',/أحدث نسخة/],['REFERENCE_EDIT_PROTECTED',/محمي/],['REFERENCE_EDIT_INVALID',/غير متاح/],['REFERENCE_EDIT_WINDOW_CONFLICT',/وقت السفر/],['private',/معاينة/],[null,/معاينة/]]){
  reason=code;
  await assert.rejects(source.post('/general/trips/edit-preview',{}),error=>{
   assert.equal(error.status,409);
   assert.match(previewMessage(error,'select_travel'),expected);
   assert.doesNotMatch(JSON.stringify(error),/private/);
   return true;
  });
 }
 reason='REFERENCE_EDIT_STALE';
 await assert.rejects(source.post('/general/trips/edit-approve',{}),e=>e.status===409&&!e.editReason);
 assert.equal(calls,7);
});

test('only the verified owner preview exposes a known reason, never the server message',async()=>{
 const body={kind:'select_travel',tripId:'trip'};
 const code='REFERENCE_EDIT_WINDOW_CONFLICT';
 const error=Object.assign(new Error('Private details'),{code});
 const host={id:'request',trips:{preview:()=>{throw error}}};
 const model=async()=>({requestId:host.id,view:{costSummary:{scope:'selected_listed_items_only'}}});
 await assert.rejects(optionEdit(host,model,false,body),e=>e.status===409&&previewReason(e)===code&&!e.message.includes('Private'));
 await assert.rejects(optionEdit(host,async()=>({requestId:'another'}),false,body),e=>e.status===409&&!previewReason(e));
 error.code='PRIVATE';
 await assert.rejects(optionEdit(host,model,false,body),e=>e===error&&!previewReason(e));
 assert.equal(previewReason({code,status:409}),undefined);
});

test('flight refusal sends only affected scheduled activity IDs and names them from the open trip',async()=>{
 const code='SELECTED_TRAVEL_ACTIVITY_CONFLICT';
 const first={id:'day-1-entry-1',kind:'activity',title:'[المتحف](https://example.test)',start:'10:00',end:'11:00'};
 const second={id:'day-2-entry-1',kind:'activity',title:'المنتزه',start:null,end:null};
 const transfer={id:'day-1-entry-2',kind:'transport',title:'قطار'};
 const view={costSummary:{scope:'selected_listed_items_only'},days:[
  {schedule:[first,transfer],optionalIdeas:[]},{schedule:[second],optionalIdeas:[]}
 ]};
 const findings=[{code,id:second.id,extra:'secret'},{code,id:first.id},{code,id:first.id},
  {code,id:transfer.id},{code,id:'day-9-entry-9'},{code:'APPOINTMENT_TRAVEL_CONFLICT',id:'private'},null];
 const host={id:'request',trips:{preview(){
  throw Object.assign(new Error('private'),{code:'REFERENCE_EDIT_WINDOW_CONFLICT',conflicts:findings});
 }}};
 const model=async()=>({requestId:'request',view});
 const body={kind:'select_travel',tripId:'trip'};
 let payload;
 await assert.rejects(optionEdit(host,model,false,body),e=>{
  payload=previewFailure(e);
  return e.status===409;
 });
 assert.deepEqual(payload,{error:'REFERENCE_EDIT_WINDOW_CONFLICT',conflicts:[{code,id:second.id},{code,id:first.id}]});
 const source=await openGeneralWebSource({location:{origin:'http://127.0.0.1:8000'},fetch:async url=>{
  if(url.endsWith('/sessions')){
   return {ok:true,json:()=>({mode:'rehearsal',networkExecuted:false,dispatchApproved:false,requestId:'a',runId:'b'})};
  }
  return {ok:false,status:409,json:()=>payload};
 }});
 await assert.rejects(source.post('/general/trips/edit-preview',body),error=>{
  const label=previewMessage(error,'select_travel',view);
  assert.match(label,/«المتحف» في اليوم 1 من 10:00 إلى 11:00.*«المنتزه» في اليوم 2/);
  assert.doesNotMatch(label,/https|قطار|private|secret|entry-|SELECTED/);
  assert.doesNotMatch(previewMessage(error,'select_lodging',view),/المتحف/);
  return true;
 });
 await assert.rejects(optionEdit(host,model,false,{...body,kind:'select_lodging'}),e=>!previewFailure(e).conflicts);
 assert.deepEqual(previewFailure({conflicts:findings}),{error:'REHEARSAL_REFUSED'});
});
test('missing or unmatched flight IDs keep the general refusal',()=>{
 for(const conflicts of [undefined,{},[],[null],[{code:'SELECTED_TRAVEL_ACTIVITY_CONFLICT',id:'day-8-entry-1'}]]){
  const error={editReason:'REFERENCE_EDIT_WINDOW_CONFLICT',conflicts};
  assert.match(previewMessage(error,'select_travel',{days:[]}),/جدول الرحلة/);
 }
});
