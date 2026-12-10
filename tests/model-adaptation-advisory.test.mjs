import test from 'node:test';
import assert from 'node:assert/strict';
import {previewModelAdaptation} from '../server/model-adaptation-advisory.mjs';
import {adaptationTemplate} from '../server/research-adaptation.mjs';
const date='2027-01-02',now=Date.parse('2027-01-02T06:00:00Z');
const a={id:'a',title:'Park',place:'Park',start:540,duration:60,earliest:540,latest:1200};
const fixed={id:'private-id',title:'Private booking',place:'Private venue',start:900,duration:60,fixed:true,bookingKey:'private-key'};
const record={id:'a',name:'Park',place:'Park',status:'tentative_review_window',issues:[],planningWindows:{[date]:{start:'09:00',end:'20:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]}};
function fixture(kind='rain'){
 const saved={result:{preview:{trip:{id:'trip',revision:1,days:[{id:'d1',date,zone:'Europe/Madrid',start:540,end:1200,activities:[a,fixed],startPlace:'Private hotel',endPlace:'Private hotel',mode:'walk'}],routes:[]}},activities:[record]}};
 const report={...adaptationTemplate(saved),signals:[{id:'s1',kind,severity:'disruptive',scope:'day',date,start:540,end:720,checkedAt:'2027-01-02T05:00:00Z',validUntil:'2027-01-02T08:00:00Z',source:'Supplied report',basis:'Reported disruption'},{id:'s2',kind:'closure',severity:'severe',scope:'activity',activityId:fixed.id,place:fixed.place,date,start:900,end:960,checkedAt:'2027-01-02T05:00:00Z',validUntil:'2027-01-02T08:00:00Z',source:'Supplied report',basis:'Reported closure'}],exposure:[{id:a.id,name:a.title,place:a.place,setting:'outdoor',basis:'User description'}]};
 return {saved,report};
}
const move={kind:'move',baseRevision:1,activityId:'a',dayId:'d1',start:720};
const options=(f,propose)=>({propose,readCurrent:()=>f.saved,clock:()=>now});
test('model selects a reviewed later visit after rain; protected closure remains review only',async()=>{
 const f=fixture(),before=structuredClone(f);
 const result=await previewModelAdaptation(f.saved,f.report,options(f,async context=>{
  assert.doesNotMatch(JSON.stringify(context),/Private|private-id|private-key/);
  assert.equal(context.protectedCount,1);
  assert.equal(context.reportVerified,false);
  assert.ok(context.activities[0].alternatives.some(x=>x.start===720));
  return move;
 }));
 assert.deepEqual(result.proposal,move);assert.equal(result.saved,false);assert.equal(result.canApprove,false);
 assert.equal(result.advice.affected.find(x=>x.protected).action,'protected_activity_contact_provider');
 assert.equal(result.requiresSourceAndWeatherRecheck,true);assert.deepEqual(f,before);
});
test('model cannot invent a time, target a protected activity, or add an approval field',async()=>{
 const f=fixture('closure');
 for(const [answer,code] of [[{...move,start:541},'MODEL_ADAPTATION_UNSUPPORTED'],[{...move,activityId:fixed.id},'MODEL_ADAPTATION_UNSUPPORTED'],[{...move,approved:true},'MODEL_ADAPTATION_INVALID'],[{...move,baseRevision:2},'MODEL_ADAPTATION_STALE']]){
  await assert.rejects(previewModelAdaptation(f.saved,f.report,options(f,async()=>answer)),{code});
 }
});
test('no usable fresh alternative skips model call; changed trip or expired signal rejects late answer',async()=>{
 const f=fixture();let calls=0;
 const stale=await previewModelAdaptation(f.saved,f.report,{...options(f,async()=>{calls++;return move}),clock:()=>Date.parse('2027-01-02T09:00:00Z')});
 assert.equal(stale.modelConsulted,false);assert.equal(stale.proposal,null);assert.equal(calls,0);
 await assert.rejects(previewModelAdaptation(f.saved,f.report,{...options(f,async()=>move),readCurrent:()=>({...f.saved,result:{...f.saved.result,preview:{...f.saved.result.preview,trip:{...f.saved.result.preview.trip,revision:2}}}})}),{code:'MODEL_ADAPTATION_STALE'});
 let at=now;
 await assert.rejects(previewModelAdaptation(f.saved,f.report,{...options(f,async()=>{at=Date.parse('2027-01-02T09:00:00Z');return move}),clock:()=>at}),{code:'MODEL_ADAPTATION_STALE'});
});
