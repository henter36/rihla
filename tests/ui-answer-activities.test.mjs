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

test('preview retains new issues on other visits and changed costs only',()=>{
 const old={id:'a',code:'ENTRY_TIMING_UNRESOLVED'};
 const next={...old,id:'b'},specific={id:'b',code:'ACTIVITY_REPLACEMENT_TIME_REVIEW'};
 const other={...old,id:'c'};
 assert.deepEqual(actions.newWarnings([old],[old,next,specific,other]),[specific,other]);
 const cost={totals:[{currency:'EUR',amount:10}],missing:[{id:'a',reason:'PRICE_UNKNOWN'}],notIncluded:[]};
 assert.equal(actions.costChanged(cost,{...cost,missing:[{id:'b',reason:'PRICE_UNKNOWN'}]}),false);
 assert.ok(actions.costChanged(cost,{...cost,totals:[]}));
 assert.ok(actions.costChanged(cost,{...cost,missing:[]}));
});

test('a second replacement keeps its own timing and connection warnings only once',()=>{
 const time={id:'visit',code:'ACTIVITY_REPLACEMENT_TIME_REVIEW'};
 const route={id:'visit',code:'ACTIVITY_REPLACEMENT_CONNECTION_REVIEW'};
 const generic={id:'visit',code:'ENTRY_TIMING_UNRESOLVED'};
 const previous=[time,route,generic,{...time,id:'other'}];
 assert.deepEqual(actions.newWarnings(previous,structuredClone(previous),'visit'),[time,route]);
});
