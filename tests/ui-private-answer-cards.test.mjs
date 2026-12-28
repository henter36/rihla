import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkSummary,checkDay,journeyStatus} from '../mobile/scripts/private-answer-cards.mjs';
function program(cards,summary='الذهاب · غير محدد العودة · غير محدد سعر مجهول'){
 return {getByTestId:id=>({evaluateAll:async()=>cards[id]??[]}),innerText:async()=>summary};
}
const card=text=>({text,booking:false});
const view={intercity:[],lodging:[{options:[{name:'A',room:'Twin'},{name:'B',room:'Suite'}]}],unresolved:['سعر مجهول'],notes:[],days:[]};
test('room labels on the wrong hotel cannot pass',async()=>{
 const render=(a,b)=>program({'lodging-option':[card('A '+a),card('B '+b)]});
 assert.equal((await checkSummary(render('Twin','Suite'),view)).stayOptions,2);
 await assert.rejects(checkSummary(render('Suite','Twin'),view),/Missing card/);
 await assert.rejects(checkSummary(program({}),view),/count mismatch/);
});
test('a transfer needs its own time range and translated mode',async()=>{
 const day={schedule:[{kind:'transport',mode:'walk',title:'A',start:'10:00',end:'10:30'}]};
 const render=s=>program({'schedule-entry':[card(s)]});
 await checkDay(render('A مشي 10:00 — 10:30'),day);
 await assert.rejects(checkDay(render('A مشي 10:30 — 10:00'),day));
});
test('archive integrity alone cannot pass the traveler journey',()=>{
 assert.equal(journeyStatus({blocked:true}),'save_blocked');
 assert.equal(journeyStatus({previouslySaved:true,reopened:true}),'no_verified_edit');
 assert.equal(journeyStatus({saved:true,edited:true,reopened:true}),'passed');
});

test('only booking links appear inside cards and inline prose survives',async()=>{
 const item={title:'Walk',bookingUrl:'https://example.test/book',evidence:[{url:'https://example.test/private',claim:'Private claim'}]};
 const render=(sourceLinks,otherLinks,booking=true)=>program({'schedule-entry':[{text:'Walk Guide',sourceLinks,otherLinks,booking}]});
 const day={schedule:[item]};
 await checkDay(render(0,0),day);
 await assert.rejects(checkDay(render(0,1),day),/Unexpected card link/);
 await assert.rejects(checkDay(render(0,0,false),day),/Booking link/);
 item.note='[Guide](https://example.test/guide)';
 const before=structuredClone(day);
 await checkDay(render(0,0),day);
 await assert.rejects(checkDay(render(1,0),day),/Unexpected source link/);
 await assert.rejects(checkDay(program({'schedule-entry':[{text:'Walk',booking:true}]}),day),/Missing card/);
 assert.deepEqual(day,before);
});
