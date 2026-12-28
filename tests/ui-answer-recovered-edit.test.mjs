import test from 'node:test';
import assert from 'node:assert/strict';
import {answerReader,canSave,noNewConflicts} from '../mobile/ui/traveler-answer.cjs';

const old={code:'ENTRY_OVERLAP',id:'elsewhere'};
const added={...old,id:'visit'};
const choice={id:'visit',delta:30,start:'12:30'};
function model(revision,conflicts){
 const fixed={id:'fixed',start:'10:00',end:'11:00'};
 const visit={id:'visit',start:revision===2?'12:00':'12:30'};
 return {requestId:'request',id:'saved',status:'projected',revision,
  review:{conflicts},view:{days:[{schedule:[fixed,visit]}]}};
}
test('a known conflict still prevents first save but does not invalidate a separate recovered edit',async()=>{
 const before=model(2,[old]);
 assert.equal(canSave(before),false);
 let writes=0;
 const reader=answerReader({generalPreview:{requestId:'request'},get:async()=>model(3,[{...old}]),
  async post(){writes++;throw Object.assign(new Error('lost'),{unverifiedReceipt:true})}});
 const saved=await reader.edit(before,choice);
 assert.equal(writes,1);
 assert.deepEqual(saved.review.conflicts,[old]);
 assert.deepEqual(saved.view.days[0].schedule[0],before.view.days[0].schedule[0]);
 assert.ok(noNewConflicts([old],[]));
 assert.equal(noNewConflicts([old],[old,old]),false);
});
test('a new conflict, replaced conflict or explicit rejection cannot become a recovered success',async()=>{
 for(const conflicts of [[old,added],[added]]){
  const reader=answerReader({generalPreview:{requestId:'request'},get:async()=>model(3,conflicts),post:async()=>{}});
  await assert.rejects(reader.edit(model(2,[old]),choice),/Unverified change/);
 }
 const reader=answerReader({generalPreview:{requestId:'request'},get:async()=>assert.fail('unexpected read'),
  async post(){throw new Error('REFERENCE_EDIT_WINDOW_CONFLICT')}});
 await assert.rejects(reader.edit(model(2,[old]),choice),/REFERENCE_EDIT_WINDOW_CONFLICT/);
});
