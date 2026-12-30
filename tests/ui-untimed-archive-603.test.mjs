import test from 'node:test';
import assert from 'node:assert/strict';
import {allowedWrite,structuralTarget,verifyActivity} from '../mobile/scripts/private-activity-check.mjs';

const fixed={id:'fixed',title:'Museum',kind:'activity',start:'10:00',end:'11:00'};
const visit={id:'flex',title:'Walk',kind:'activity',start:null,end:null};
const idea={...visit,id:'idea',title:'Garden'};
const transfer={kind:'transport',id:'leg',links:['flex'],mode:'walk'};
const day={id:'day',schedule:[fixed,transfer,visit],optionalIdeas:[idea]};
const before={id:'trip',revision:2,view:{days:[day]},review:{conflicts:[]},
 activityChoices:[{activityId:'flex',optionIds:['idea'],canRemove:true}]};
function previewEdit(command){
 assert.equal(command.activityId,'flex');
 return {previousEntry:visit,replacementEntry:command.optionId?{...idea,id:'flex',replacementOptionId:'idea'}:null,
  bookingExecuted:false,previewFingerprint:'expected',review:{conflicts:[]},costSummary:{totals:[]}};
}
test('untimed copy only accepts approval bound to the offered same-day preview',()=>{
 const target=structuralTarget(before,{previewEdit});
 assert.equal(target.command.kind,'replace_activity');
 const approve=(command,previewFingerprint)=>allowedWrite('/general/trips/edit-approve',
  {postDataJSON:()=>({command,previewFingerprint})},target);
 assert.equal(approve(target.command,'expected'),'replace_activity');
 assert.equal(approve({...target.command,activityId:'fixed'},'expected'),null);
 assert.equal(approve(target.command,'wrong'),null);
 assert.equal(allowedWrite('/general/run',{},target),null);
});
test('conflicting replacement permits only an offered removal and keeps neighbours and appointments',()=>{
 const trips={previewEdit(command){
  if(command.optionId)throw Object.assign(new Error(),{code:'REFERENCE_EDIT_WINDOW_CONFLICT'});
  return previewEdit(command);
 }};
 const target=structuralTarget(before,trips);
 assert.equal(target.command.kind,'remove_activity');
 const after=structuredClone(before);
 after.revision++;
 after.view.costSummary=target.preview.costSummary;
 const entries=after.view.days[0].schedule;
 entries.pop();
 entries[1].links=[];
 const verify=()=>verifyActivity(before,after,before.view,target);
 verify();
 entries[0].start='10:15';
 assert.throws(verify);
 entries[0].start='10:00';
 entries[1].mode='car';
 assert.throws(verify);
 assert.equal(structuralTarget({...before,activityChoices:[]},trips),undefined);
});
