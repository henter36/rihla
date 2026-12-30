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

function timed(revision){
 const trip=model(revision,[]);
 trip.view.days[0].schedule[1].end=revision===2?'12:45':'13:15';
 trip.view.lodging=[{room:'family'}];
 return trip;
}
test('an edit receipt must preserve the appointment, duration and all unrelated content',async()=>{
 for(const alter of [
  trip=>{trip.view.days[0].schedule[0].start='10:15'},
  trip=>{trip.view.days[0].schedule[1].end='13:00'},
  trip=>{trip.view.days[0].schedule.reverse()},
  trip=>{trip.view.lodging[0].room='other'},
  trip=>{trip.view.days[0].schedule.pop()},
  trip=>{trip.status='unavailable'}
 ]){
  const changed=timed(3);
  alter(changed);
  let reads=0;
  const reader=answerReader({generalPreview:{requestId:'request'},get:async()=>{reads++;return changed},post:async()=>{}});
  await assert.rejects(reader.edit(timed(2),choice),/Unverified change/);
  assert.equal(reads,1);
 }
});
test('lost approval and lost first verification retry only the GET, once',async()=>{
 for(const persistent of [false,true]){
  const calls=[];
  const before=timed(2);
  const reader=answerReader({generalPreview:{requestId:'request'},
   async post(){calls.push('POST');throw Object.assign(new Error('lost approval'),{unverifiedReceipt:true})},
   async get(path){
    calls.push(path);
    if(persistent||calls.length===2)throw Object.assign(new Error('lost read'),{unverifiedReceipt:false});
    return timed(3);
   }});
  if(persistent)await assert.rejects(reader.edit(before,choice),/lost read/);
  else assert.deepEqual(await reader.edit(before,choice),timed(3));
  assert.deepEqual(before,timed(2));
  assert.deepEqual(calls,['POST','/trips/saved/model','/trips/saved/model']);
 }
});
test('an explicit read rejection is final, and opening a trip never retries silently',async()=>{
 let reads=0;
 const reader=answerReader({generalPreview:{requestId:'request'},post:async()=>{},
  async get(){reads++;throw reads===1?Object.assign(new Error('forbidden'),{status:403}):Object.assign(new Error('offline'),{unverifiedReceipt:false})}});
 await assert.rejects(reader.edit(timed(2),choice),/forbidden/);
 await assert.rejects(reader.read(timed(2)),/offline/);
 assert.equal(reads,2);
});

test('a saved draft survives lost list and model reads without a second save',async()=>{
 const calls=[];
 const saved=timed(2);
 const draft={...saved,id:undefined,revision:1};
 const reader=answerReader({generalPreview:{requestId:'request'},
  async post(){calls.push('POST');throw Object.assign(new Error('lost'),{unverifiedReceipt:true})},
  async get(path){
   const first=!calls.includes(path);
   calls.push(path);
   if(first)throw Object.assign(new Error('interrupted'),{unverifiedReceipt:false});
   return path==='/me/trips'?{trips:[saved]}:saved;
  }});
 assert.deepEqual(await reader.save(draft),saved);
 assert.deepEqual(calls,['POST','/me/trips','/me/trips','/trips/saved/model','/trips/saved/model']);
});
