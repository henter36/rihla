import test from 'node:test';
import assert from 'node:assert/strict';
import answers from '../mobile/ui/traveler-answer.cjs';

const draft={requestId:'one',revision:1,status:'projected',review:{conflicts:[]},
 view:{days:[{schedule:[{id:'a',start:'09:00',end:'10:00'}]}]}};
const saved={...draft,id:'trip',revision:2};
function setup(){
 let writes=0,read,result,refused=false;
 const source={generalPreview:{requestId:'one'},
  async post(){
   writes++;
   throw Object.assign(new Error('Missing response'),{unverifiedReceipt:!refused});
  },
  async get(path){
   if(path==='/me/trips')return {trips:[saved]};
   assert.equal(path,'/trips/trip/model');
   if(!result)throw Object.assign(new Error('Offline'),{unverifiedReceipt:false});
   return result;
  }};
 const reader=answers.answerReader(source,check=>{read=check});
 return {reader,reads:()=>read,writes:()=>writes,refuse:()=>{refused=true},retry:value=>{result=value;return read()}};
}

test('repeat verification after save keeps identity, revision, content and diagnostics checks',async()=>{
 const f=setup();
 await assert.rejects(f.reader.save(draft),/Offline/);
 await assert.rejects(f.retry(null),/Offline/);
 for(const change of [{requestId:'other'},{id:'other'},{revision:3},{view:{}},{review:{conflicts:[{}]}}]){
  await assert.rejects(f.retry({...saved,...change}));
 }
 assert.deepEqual(await f.retry(saved),saved);
 assert.equal(f.writes(),1);
});

test('time change recovery verifies the exact shift without writing again',async()=>{
 const f=setup();
 await assert.rejects(f.reader.edit(saved,{id:'a',start:'09:15',delta:15}),/Offline/);
 await assert.rejects(f.retry({...saved,revision:3}),/Unverified change/);
 const edited={...saved,revision:3,view:{days:[{schedule:[{id:'a',start:'09:15',end:'10:15'}]}]}};
 assert.deepEqual(await f.retry(edited),edited);
 assert.equal(f.writes(),1);
});

test('a rejected save does not offer receipt recovery',async()=>{
 const f=setup();
 f.refuse();
 await assert.rejects(f.reader.save(draft),/Missing response/);
 assert.equal(f.reads(),undefined);
});
