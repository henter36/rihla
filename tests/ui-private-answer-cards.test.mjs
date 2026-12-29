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
test('ideas are checked separately from scheduled entries and keep their order',async()=>{
 const day={schedule:[{title:'Walk'}],optionalIdeas:[{title:'Museum'},{title:'Park'}]};
 const render=ideas=>program({'schedule-entry':[card('Walk')],'optional-idea':ideas.map(idea=>card(idea))});
 assert.deepEqual(await checkDay(render(['Museum','Park']),day),{entrySources:0,ideaSources:0,optionalIdeas:2});
 await assert.rejects(checkDay(render(['Park','Museum']),day));
 await assert.rejects(checkDay(render(['Museum']),day));
});
test('a price must match the actual price line including unit, basis and observed date',async()=>{
 const price={amount:100,currency:'EUR',unit:'للغرفة',basis:'estimate',observedAt:'2026-12-25'};
 const day={schedule:[{title:'Walk',price}]};
 const correct='100 EUR · للغرفة · تقديري · 25 ديسمبر 2026';
 const render=priceText=>program({'schedule-entry':[{...card('Walk '+correct),priceText}]});
 await checkDay(render(correct),day);
 for(const wrong of ['1'+correct,correct.replace('للغرفة','للشخص'),correct.replace('25','26'),correct.replace('تقديري','منشور'),null]){
  await assert.rejects(checkDay(render(wrong),day));
 }
});
test('a hotel address cannot be supplied by a different card',async()=>{
 const hotel={...view,lodging:[{options:[{name:'Inn',address:'Old Street',room:'Suite'}]}]};
 await assert.rejects(checkSummary(program({'lodging-option':[card('Inn Suite')]}),hotel));
});

test('transfer addresses and meeting point must appear in the right card',async()=>{
 const from={name:'Hotel',address:'North door',city:'Madrid',country:'Spain'};
 const to={name:'Gallery',address:'Gate B',city:'Toledo',country:'Spain'};
 const place={name:'Meeting desk',address:'Hall 1'};
 const day={schedule:[{kind:'transport',title:'Transfer',mode:'bus',from,to,place}]};
 const render=text=>program({'schedule-entry':[card(text)]});
 const text='Transfer حافلة Meeting desk Hall 1 Hotel North door Madrid Spain Gallery Gate B Toledo Spain';
 await checkDay(render(text),day);
 for(const field of ['Meeting desk','Hall 1','North door','Gate B','Madrid','Toledo','Spain']){
  await assert.rejects(checkDay(render(text.replaceAll(field,'')),day),/Missing card/);
 }
});
test('a flight cannot borrow its terminal or city from another option',async()=>{
 const option=address=>({mode:'flight',connections:[],departurePlace:{name:'Airport',address,city:'Madrid'},arrivalPlace:{name:'Paris'}});
 const trip={...view,lodging:[],outbound:{recommended:option('Terminal 1'),alternatives:[option('Terminal 2')]}};
 const render=(a,b)=>program({'travel-option':[a,b].map(value=>card('طيران Airport Madrid Paris '+value))},'العودة · غير محدد المبيت غير محدد سعر مجهول');
 await checkSummary(render('Terminal 1','Terminal 2'),trip);
 await assert.rejects(checkSummary(render('Terminal 2','Terminal 1'),trip),/Missing card/);
});
