import test from 'node:test';
import assert from 'node:assert/strict';
import {periodDisplay,answerSummary} from '../mobile/scripts/traveler-answer-session.mjs';

const period={startDate:'2027-06-01',endDate:'2027-06-02'};
const model={requestId:'one',...period,view:{period,days:[],stops:[]}};
const input={requestId:'one',...period};

test('native answer distinguishes supplied, partial, mismatched and unavailable input',()=>{
 assert.equal(periodDisplay(model,input),model);
 for(const source of [undefined,{requestId:'one'},{...input,endDate:null},
  {...input,startDate:'2027-05-31'},{...input,requestId:'two'}]){
  const output=periodDisplay(model,source);
  assert.deepEqual(output,{...model,proposedDates:true});
  assert.equal(answerSummary(output).proposedDates,true);
  assert.equal(output.view,model.view);
 }
 assert.equal(Object.hasOwn(model,'proposedDates'),false);
});

test('no suggested boundary means no proposal',()=>{
 for(const value of [null,{startDate:null,endDate:null},{startDate:input.startDate,endDate:null}]){
  const partial={...model,view:{...model.view,period:value}};
  assert.equal(periodDisplay(partial,input),partial);
 }
});
