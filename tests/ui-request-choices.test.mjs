import {nextRange} from '../mobile/ui/written-trip.cjs';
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
test('manual interests win and negated museums and calm do not become requirements',()=>{
 const text='إلى مدريد، بدون متاحف ولا هدوء';
 const value=fields.infer({},text);
 assert.deepEqual(value.interests,[]);
 assert.equal(value.wholePace,null);
 assert.equal(value.preferences,text);
 assert.deepEqual(fields.infer(fields.manual(value,'interests',{interests:['food']}),text).interests,['food']);
});
test('an unqualified date range never supplies a year or a family count',()=>{
 const request=fields.infer({},'مدريد مع العائلة من ٤ إلى ٨ مايو');
 assert.equal(request.writtenWhen,'4–8 مايو · السنة غير محددة');
 assert.equal(request.startDate,undefined);
 assert.equal(request.party,'عائلة');
 assert.equal(request.partySelected,false);
 const full=fields.infer({},'مدريد مع زوجتي من 4 إلى 8 مايو 2027');
 assert.equal(full.startDate,'2027-05-04');
 assert.equal(full.days,5);
 assert.equal(full.adults,2);
 assert.equal(fields.infer({},'أسبوع في مايو').durationDays,7);
 assert.equal(fields.infer({},'خمسة أيام في دبي').durationDays,5);
 assert.equal(fields.infer({},'مدريد في مايو').writtenWhen,'مايو');
});
test('departure offsets, companions and unconfirmed ranges stay separate',()=>{
 const after=fields.infer({},'نسافر دبي بعد أسبوع بدون أطفال');
 assert.equal(after.durationDays,null);
 assert.equal(fields.infer({},'نسافر دبي لمدة أسبوع').durationDays,7);
 assert.equal(fields.infer({},'بعد ٥ أيام').durationDays,null);
 assert.equal(fields.infer({},'بعد أسبوع لمدة ٣أيام').durationDays,3);
 assert.equal(after.party,null);
 assert.equal(fields.infer({},'مع أصدقائي').party,'أصدقاء');
 assert.equal(fields.infer({},'بعد أسبوع لمدة خمسة أيام').durationDays,5);
 const may=fields.infer({},'مدريد 4–8 مايو');
 assert.deepEqual(nextRange(may.tentative,'2026-12-28'),{start:'2027-05-04',end:'2027-05-08'});
 assert.equal(fields.forSubmission(may).startDate,undefined);
});

import {durationNotice,flexibleRequest} from '../mobile/ui/general-entry.cjs';
test('confirmed dates supersede hidden duration without losing the original wording',()=>{
 const text='أسبوع في مدريد من 4 إلى 8 مايو';
 const written=fields.infer({},text);
 const form={...written,startDate:'2027-05-04',lastDate:'2027-05-08'};
 assert.match(durationNotice(form),/5 أيام.*7 أيام/);
 const input=flexibleRequest(form,'request');
 assert.equal(Object.hasOwn(input,'durationDays'),false);
 assert.equal(input.travelerScenario.preferences,text);
 assert.equal(input.endDate,form.lastDate);
 assert.equal(durationNotice({...form,durationDays:5}),'');
 assert.equal(flexibleRequest({...form,lastDate:''},'request').durationDays,7);
 assert.equal(flexibleRequest(written,'request').durationDays,7);
});
