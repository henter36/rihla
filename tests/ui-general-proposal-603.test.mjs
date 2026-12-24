import test from 'node:test';
import assert from 'node:assert/strict';
import {propose} from '../mobile/ui/general-proposal.cjs';
import {modelDetails} from '../mobile/scripts/general-model-details.mjs';

test('preview gaps never finalize; a lost response only reads the bound request',async()=>{
 const input={destination:'مسقط'},binding={id:'b'},calls=[];
 const session={
  preview:async()=>({status:'needs_contract',locked:false}),
  run:async(value,b)=>{assert.equal(value,input);assert.equal(b,binding);calls.push('run');throw Object.assign(new Error('lost'),{unverifiedReceipt:true})},
  recover:async()=>{calls.push('read');return {status:'completed'}}
 };
 assert.equal((await propose(session,input)).status,'needs_contract');
 session.preview=async()=>({status:'preview',binding,locked:false,contractGaps:[]});
 assert.equal((await propose(session,input)).status,'completed');
 assert.deepEqual(calls,['run','read']);
});
test('show all cited HTTPS sources once per subject without quotes or an invented verification',()=>{
 const citations=['https://a.invalid','https://b.invalid','https://a.invalid','javascript:alert(1)','https://x:y@c.invalid'].map(url=>({url,quote:'secret'}));
 const visit={title:'متحف',hours:{citations},openingStart:0,price:{amount:0,currency:'SAR'}};
 const day={id:'day',visits:[visit],legs:[],preliminaryOptions:[]};
 const journey={dayBindings:[],lodging:[],intercity:[]};
 const [details]=modelDetails({days:[day],journey});
 assert.deepEqual(details.entries,[{title:'متحف',lines:['يفتح 00:00','0 SAR'],sources:['https://a.invalid/','https://b.invalid/']}]);
});
