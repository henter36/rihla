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

import answerCopy from '../mobile/ui/answer-copy.cjs';
test('card attribution is distinct, safe and excludes booking and inline duplicates',()=>{
 const link=url=>({url,claim:'Private claim',excerpt:'Private excerpt'});
 const item={note:'[inline](https://example.test/info)',bookingUrl:'https://example.test/book',
  evidence:[link('https://example.test/info'),link('https://example.test/book'),link('http://example.test/a'),link('https://u:p@example.test/'),link('data:text/plain,example')],
  place:{evidence:[link('https://example.test/place')]},price:{evidence:[link('https://example.test/price'),link('https://example.test/place')]}};
 const before=structuredClone(item);
 assert.deepEqual(answerCopy.cardSources(item),['https://example.test/price','https://example.test/place']);
 assert.deepEqual(item,before);
});
test('a card with separate source evidence needs a rendered attribution',async()=>{
 const day={schedule:[{title:'Walk',evidence:[{url:'https://example.test/info'}]}]};
 const render=sourceLinks=>program({'schedule-entry':[{...card('Walk'),sourceLinks}]});
 await assert.rejects(checkDay(render(0),day),/Attribution/);
 assert.equal((await checkDay(render(1),day)).entrySources,1);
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
