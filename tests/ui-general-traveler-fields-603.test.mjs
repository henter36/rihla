import test from 'node:test';
import assert from 'node:assert/strict';
import {travelerScenario,contractNotes} from '../mobile/ui/general-traveler-fields.cjs';
const point={date:'2027-03-26',time:'٢٢:٠٠',offset:'-04:00'};

test('only current traveler fields reach the scenario, no implicit origin, preset text or default budget',()=>{
 const form={preferences:' طلب حر ',budget:'٢٨٠٠٫٥',currency:'sar',arrival:{from:point},
  scenario:{preferences:'hidden'},acceptance:['hidden'],profileId:'hidden'};
 const first=travelerScenario(form);
 assert.deepEqual(first,{preferences:'طلب حر',totalBudget:{amount:2800.5,currency:'SAR'},
  arrival:{earliest:'2027-03-26T22:00:00-04:00',latest:'2027-03-26T22:00:00-04:00'}});
 Object.assign(form,{budget:'',arrival:null,preferences:'بعد التعديل'});
 assert.deepEqual(travelerScenario(form),{preferences:'بعد التعديل'});
 assert.equal(first.totalBudget.amount,2800.5);
 form.preferences='';
 assert.equal(travelerScenario(form),undefined);
});
test('local windows use absolute order and preserve both offsets across midnight',()=>{
 const from={...point,time:'23:45'},to={...point,date:'2027-03-27',time:'00:05',offset:'-05:00'};
 assert.deepEqual(travelerScenario({departure:{from,to},dateLineCrossing:true}),
  {departure:{earliest:'2027-03-26T23:45:00-04:00',latest:'2027-03-27T00:05:00-05:00'},dateLineCrossing:true});
 assert.throws(()=>travelerScenario({arrival:{from:to,to:from}}));
 assert.throws(()=>travelerScenario({departure:{from},arrival:{from:to}}));
});
test('unrepresentable entries remain editable and unsupported routes have visible reasons',()=>{
 for(const patch of [{offset:''},{offset:'+15:00'},{date:'2027-02-30'},{time:'25:10'}]){
  const form={arrival:{from:{...point,...patch}}},before=structuredClone(form);
  assert.throws(()=>travelerScenario(form));
  assert.deepEqual(form,before);
 }
 for(const budget of ['-5','12x','0xFF'])assert.throws(()=>travelerScenario({budget,currency:'SAR'}));
 const notes=contractNotes(['ORIGIN_UNRESOLVED_V3','DIFFERENT_RETURN_CITY_V3','DATE_LINE_NOT_PROVEN','other']);
 assert.equal(new Set(notes).size,4);
 assert.match(notes[0],/فارغة/);
});
