import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import options from '../mobile/ui/answer-options.cjs';
const summary={scope:'selected_listed_items_only',missing:[{reason:'ROOM_COUNT_UNKNOWN'}],notIncluded:['local_transport'],
 options:[{id:'room',basis:'one_room_reference',observedAt:'2027-01-01',quantity:4,amount:400,currency:'EUR'}]};
const review={conflicts:[],unresolved:[]};
const model={id:'a',revision:3,view:{lodging:[{id:'stay',selectedOptionId:'first'}]}};
test('room reference remains separate from subtotal, unknown prices remain unknown',()=>{
 assert.match(options.estimate(summary,'room'),/غرفة واحدة.*400 EUR/);
 assert.equal(options.estimate(summary,'other'),null);
 assert.match(options.subtotal(summary),/عدد الغرف.*التنقل المحلي/);
});
test('lost approval is read once and a different selection or changed subtotal cannot confirm success',async()=>{
 let approvals=0;
 const post=async(path,command)=>{
  if(path.endsWith('preview'))return {...command,status:'option_edit_preview',previewFingerprint:'digest',
   bookingExecuted:false,previousOptionId:'first',costSummary:summary,review};
  approvals++;
  throw Object.assign(new Error('lost'),{unverifiedReceipt:true});
 };
 const saved={review,view:{costSummary:summary,lodging:[{id:'stay',selectedOptionId:'room'}]}};
 const api=options.optionApi(post,async key=>{
  assert.deepEqual(key,{id:'a',revision:4});return saved;
 },isDeepStrictEqual);
 const select=()=>api.preview(model,'select_lodging','stay','room');
 assert.equal(await api.approve(await select()),saved);
 assert.equal(approvals,1);
 saved.view.costSummary={...summary,missing:[]};
 await assert.rejects(api.approve(await select()));
 saved.view.costSummary=summary;saved.view.lodging[0].selectedOptionId='first';
 await assert.rejects(api.approve(await select()));
});
test('elapsed time respects offsets and known durations, never interprets a local time by itself',()=>{
 const flight={departure:'2027-05-04T04:00+03:00',arrival:'2027-05-04T09:00+02:00',durationMinutes:null};
 assert.equal(options.elapsed(flight),360);
 assert.equal(options.elapsed({...flight,durationMinutes:355}),355);
 assert.equal(options.elapsed({...flight,arrival:'2027-05-04T09:00'}),null);
});
test('combined quotes on multiple segments are not shown as an independent subtotal',()=>{
 const view={outbound:{recommended:{id:'a'},alternatives:[]},intercity:[],return:{recommended:{id:'b'},alternatives:[]}};
 const price={id:'a',unit:'per booking',basis:'explicit_total'};
 assert.ok(options.ambiguous({selected:[price]},view));
 assert.equal(options.ambiguous({selected:[{...price,unit:'total per direction'}]},view),false);
 assert.equal(options.ambiguous({selected:[price]},{...view,return:null}),false);
});
test('the traveler sees missing flights and lodging and only comparable room differences',async()=>{
 const {exclusions,roomDifference}=await import('../mobile/ui/answer-price-copy.cjs');
 const flight={recommended:{mode:'flight',id:'fly'},alternatives:[],id:'outbound'};
 const view={outbound:flight,intercity:[],lodging:[{}]};
 const row={id:'fly',reason:'UNIT_UNKNOWN'};
 assert.equal(exclusions({missing:[row],selected:[row]},view),'لا يشمل الطيران والمبيت');
 assert.equal(exclusions({missing:[],selected:[row]},view),'لا يشمل المبيت');
 const room={basis:'one_room_reference',quantity:4,observedAt:'2026-12-27',currency:'EUR',amount:640,id:'a'};
 const quote={options:[room,{...room,id:'b',amount:540}]};
 assert.match(roomDifference(quote,'a','b'),/أقل بمقدار 100 EUR/);
 quote.options[1].currency='SAR';
 assert.match(roomDifference(quote,'a','b'),/العملتان مختلفتان/);
});
