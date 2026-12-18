import test from 'node:test';
import assert from 'node:assert/strict';
import choices from '../mobile/ui/destination-choice.cjs';
import tr from '../mobile/ui/trip-request-model.cjs';

test('v32 preserves stop order and a free-form final destination at dated handoff',()=>{
 const {value}=choices.selection(['مدريد','برشلونة'],' سان سيباستيان ');
 const req=tr.setField(tr.newRequest({id:'start'}),'destination',value);
 const dated=tr.setField(req,'when',{mode:'dates',start:'2030-01-02',end:'2030-01-04'});
 assert.equal(tr.toNewTripForm(dated,null,{},14).form.destination,'مدريد، برشلونة، سان سيباستيان');
});
test('aliases, vowel marks and whitespace do not create duplicates',()=>{
 for(const draft of [' MADRID ','مَدْرِيد','مدريد، باريس']) assert.ok(choices.selection(['مدريد'],draft).error);
 assert.deepEqual(choices.suggestions(['مدريد'],'par'),['باريس']);
 assert.deepEqual(choices.suggestions(['مدريد'],'mad'),[]);
});
test('clear selection and reject overflow before normalization truncates it',()=>{
 assert.equal(choices.selection([],'  ').value,'');
 assert.ok(choices.selection(['مدريد'],'س'.repeat(200)).error);
});
test('keep same-day and later returns, clear only stale returns',()=>{
 for(const end of ['2030-01-02','2030-01-04',null]) assert.equal(choices.changeStart('2030-01-02',end).end,end);
 assert.equal(choices.changeStart('2030-01-02','2030-01-01').end,null);
});

test('Home validates before first interaction and retains invalid input for repair',()=>{
 for(const raw of ['مدريد، Madrid','،',' ، ، ','س'.repeat(201),'مدريد، '+'س'.repeat(198)]){
  const field=choices.destinationState([],raw,raw.includes('،'));
  assert.ok(field.error);
  assert.equal(field.draft,raw);
  assert.equal(field.value,'');
  assert.equal(tr.check(tr.setField(tr.newRequest({id:'home'}),'destination',field.value)).ok,false);
 }
});

test('Home keeps a single name editable, accepts a valid route and preserves stops on error',()=>{
 const single=choices.destinationState([],'مدريد');
 assert.equal(single.draft,'مدريد');
 const list=choices.destinationState([],'مدريد، باريس',true);
 assert.deepEqual(list.stops,['مدريد','باريس']);
 assert.equal(list.value,'مدريد، باريس');
 const invalid=choices.destinationState(list.stops,'Madrid',true);
 assert.deepEqual(invalid.stops,list.stops);
 assert.equal(invalid.draft,'Madrid');
 assert.equal(choices.destinationState(invalid.stops,'روما').value,'مدريد، باريس، روما');
});
