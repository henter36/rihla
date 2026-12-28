import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import actions from '../mobile/ui/answer-activities.cjs';
const item={id:'a',title:'Gallery',kind:'activity',start:'12:00'};
const fixed={id:'b',title:'Protected',kind:'activity',start:'15:00'};
const idea={id:'idea',title:'Walk',kind:'activity',start:null};
const day={id:'day',schedule:[item,fixed],optionalIdeas:[idea]};
const model={id:'trip',revision:3,activityChoices:[{activityId:'a',canRemove:true,optionIds:['idea']}],view:{days:[day]}};
const review={unresolved:[],conflicts:[]};
const costSummary={scope:'selected_listed_items_only'};
test('only offered same-day edits can request a preview',()=>{
 assert.throws(()=>actions.activityPlan(model,'b'));
 assert.throws(()=>actions.activityPlan(model,'a','not-offered'));
 assert.throws(()=>actions.activityPlan({...model,view:{days:[{...day,optionalIdeas:[]}]}},'a','idea'));
 assert.equal(actions.activityPlan(model,'a').replacement,null);
});
test('lost activity approvals verify all slots and the consumed idea without a second write',async()=>{
 const replacement={...idea,id:'a',replacementOptionId:idea.id};
 const savedDay={...day,schedule:[replacement,fixed],optionalIdeas:[]};
 let writes=0;
 const api=actions.activityApi(async(path,command)=>{
  if(path.endsWith('preview'))return {...command,status:'activity_edit_preview',previousEntry:item,replacementEntry:replacement,
   bookingExecuted:false,previewFingerprint:'receipt',review,costSummary};
  writes++;
  throw Object.assign(new Error('lost'),{unverifiedReceipt:true});
 },async key=>{
  assert.deepEqual(key,{id:'trip',revision:4});
  return {view:{days:[savedDay],costSummary},review};
 },isDeepStrictEqual);
 const pending=await api.preview(model,'a','idea');
 await api.approve(pending);
 assert.equal(writes,1);
 savedDay.optionalIdeas=[idea];
 await assert.rejects(api.approve(pending));
 savedDay.optionalIdeas=[];
 savedDay.schedule[1]={...fixed,start:'16:00'};
 await assert.rejects(api.approve(pending));
});
