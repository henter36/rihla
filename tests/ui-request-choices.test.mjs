import test from 'node:test';
import assert from 'node:assert/strict';
import fields from '../mobile/ui/request-choices.cjs';
import {travelerScenario} from '../mobile/ui/general-traveler-fields.cjs';
import {copy} from '../mobile/ui/answer-copy.cjs';
import {ownerSession} from '../mobile/scripts/general-owner.mjs';

test('written suggestions yield to edits, and the original prose survives submission',()=>{
 const t='  مدريد ٥ أيام مع العائلة ومتاحف  ';
 const first=fields.infer({choices:true},t);
 assert.equal(first.destination,'مدريد');
 assert.equal(first.durationDays,5);
 const changed=fields.manual(first,'destination',{destination:'فيينا'});
 const final=fields.forSubmission(fields.infer(changed,t),'Europe/Vienna');
 assert.equal(final.destination,'فيينا');
 assert.equal(final.appointmentZone,'Europe/Vienna');
 assert.equal(travelerScenario(final).preferences,t);
 assert.equal(final.startDate,undefined);
});
test('no age is supplied for an unknown child and a known infant remains zero',()=>{
 const party={children:2,ages:[0,null],month:'مايو 2027'};
 const partial=fields.forSubmission(party);
 assert.equal(partial.childAges,undefined);
 assert.match(partial.preferences,/الطفل 1 · 0/);
 assert.doesNotMatch(partial.preferences,/الطفل 2/);
 assert.equal(partial.startDate,undefined);
 assert.deepEqual(fields.forSubmission({...party,ages:[0,5]}).childAges,[0,5]);
});
test('inline references keep numbers and working source targets without visible URLs',()=>{
 const original='السعر [50 يورو](https://example.test/offer) للشخص https://example.test/offer';
 assert.deepEqual(copy(original),{text:'السعر 50 يورو للشخص',sources:['https://example.test/offer']});
 assert.equal(copy('https://name:password@example.test/').sources.length,0);
});
test('only an explicit matching origin is reused and only on a new owner session',async()=>{
 const open=(input,locked=false)=>ownerSession({forOwner:()=>({
  createSession:()=>({mode:'operator',requestId:'new',locked}),
  trips:{list:()=>[{requestId:'old'}]},result:()=>({context:{input}})
 })},'owner',undefined,true);
 const input={requestId:'old',origin:'الرياض'};
 assert.equal((await open(input)).previousOrigin,'الرياض');
 assert.equal((await open(input,true)).previousOrigin,null);
 assert.equal((await open({...input,requestId:'other'})).previousOrigin,null);
});
