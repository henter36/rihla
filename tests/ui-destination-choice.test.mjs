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
