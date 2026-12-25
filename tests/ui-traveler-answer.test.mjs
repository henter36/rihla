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
 for(const link of ['file:///x','javascript:alert(1)','https://user:x@example.test/',null])assert.equal(reader.safeLink(link),null);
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
