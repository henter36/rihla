import test from 'node:test';
import assert from 'node:assert/strict';
import answers from '../mobile/ui/traveler-answer.cjs';
import {saveAnswer} from '../mobile/scripts/traveler-answer-session.mjs';

const requestId='test-request';
const base={status:'projected',requestId,revision:1,review:{conflicts:[],unresolved:[]}};
const empty={days:[],lodging:[],intercity:[],question:'متى تود السفر؟'};
const fare={carrier:'ناقل تجريبي'};
const stay={options:[{name:'مبيت تجريبي'}]};
const idea={schedule:[],optionalIdeas:[{title:'جولة حرة'}]};

test('a draft can contain only travel, lodging or an optional idea even with an open question',()=>{
 for(const part of [
  {outbound:{recommended:fare}},{return:{alternatives:[fare]}},
  {intercity:[{alternatives:[{mode:'train'}]}]},{lodging:[stay]},{days:[idea]}
 ]){
  const draft={...base,view:{...empty,...part}};
  assert.equal(answers.canSave(draft),true);
  assert.equal(answers.canSave({...draft,review:{conflicts:[{code:'PROTECTED_APPOINTMENT_CHANGED'}]}}),false);
 }
});

test('a question, empty placeholders and conflicts do not start any save request',async()=>{
 const calls=[];
 const reader=answers.answerReader({generalPreview:{requestId},get:path=>calls.push(path),post:path=>calls.push(path)});
 const placeholders={...empty,days:[{schedule:[],optionalIdeas:[]}],lodging:[{options:[]}],
  outbound:{recommended:null,alternatives:[{carrier:'  ',connections:[]}]},stops:[{city:'مدريد'}]};
 for(const value of [{view:empty},{view:placeholders},
  {view:{...empty,lodging:[stay]},review:{conflicts:[{code:'ENTRY_OVERLAP'}]}}]){
  await assert.rejects(reader.save({...base,...value}),/Invalid draft/);
 }
 assert.deepEqual(calls,[]);
});

test('the host still gates a useful undated draft and the reader recovers one lost approval',async()=>{
 const draft={...base,view:{...empty,lodging:[stay]}};
 const saved={...draft,id:'trip',revision:2};
 const result={travelerAnswer:draft,review:{canSaveDraft:false}};
 const body={saveMode:'draft',baseRevision:1,acceptTentativeActivities:true};
 let writes=0;
 const host={id:requestId,recover:async()=>({requestId,status:'completed',receipt:{receiptId:'receipt'}}),
  trips:{save:async()=>{writes++;return {status:'saved',bookingExecuted:false,trip:saved}}}};
 await assert.rejects(saveAnswer(host,body,draft,result),{status:409});
 assert.equal(writes,0);
 result.review.canSaveDraft=true;
 const reader=answers.answerReader({generalPreview:{requestId},
  async post(path,payload){
   assert.equal(path,'/itineraries/'+requestId+'/approve');
   await saveAnswer(host,payload,draft,result);
   throw Object.assign(new Error('offline'),{unverifiedReceipt:true});
  },
  async get(path){return path==='/me/trips'?{trips:[saved]}:saved}
 });
 assert.deepEqual(await reader.save(draft),saved);
 assert.equal(writes,1);
});
