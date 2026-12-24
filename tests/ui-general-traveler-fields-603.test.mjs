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

import {initialForm,previewRequest,buildRequest} from '../mobile/ui/new-trip-model.cjs';
import {buildGeneration,buildWholeGeneration} from '../mobile/generation-form.cjs';
const id='e535cadb-a410-4a27-a86e-cf2e9806ef73',now=Date.UTC(2026,11,20);
test('preview carries only the current trip without dispatch consent or a mandatory departure',()=>{
 const form={...initialForm(now),wholeJourney:true,destination:'مسقط وصور',days:1,preferences:'طلب حر',originCountry:'قديم'};
 const preview=previewRequest(form,id,now);
 assert.deepEqual(preview,{requestId:id,destination:form.destination,startDate:form.startDate,endDate:form.startDate,
  planning:{},travelers:{adults:1,children:0},travelerScenario:{preferences:'طلب حر'}});
 assert.throws(()=>buildRequest(form,id,now),/مدينة المغادرة/);
 form.origin='المنامة';
 for(const build of [buildGeneration,buildWholeGeneration])assert.throws(()=>build(form,id,undefined,now),/تأكيد/);
 assert.equal(buildRequest(form,id,now).consent,true);
});
test('edited trip preserves both protected appointments and child ages without a preset case',()=>{
 const form={...initialForm(now),destination:'دبي',children:2,adults:2,childAges:[3,8],appointmentZone:'Asia/Dubai',
  travelModes:['rail','flight'],preferences:'طبيعة',budget:'٢٠٠٠',currency:'SAR'};
 form.fixed=['11:00','16:00'].map(start=>({start,date:form.startDate,title:'موعد',place:'موقع',duration:'60'}));
 const input=previewRequest(form,id,now);
 assert.deepEqual(input.fixedAppointments.map(a=>a.start),[660,960]);
 assert.deepEqual(input.activityPreferences.childAges,[3,8]);
 assert.deepEqual(input.planning,{zone:'Asia/Dubai',mobility:{kind:'prefer',modes:['rail','flight']}});
 form.fixed[1].start='11:15';
 assert.throws(()=>previewRequest(form,id,now),/متداخلة/);
});

test('wall times use the entered zone and date, including DST gaps and repeated hours',()=>{
 const input={appointmentZone:'America/New_York',arrival:{from:{...point,offset:''}}};
 assert.equal(travelerScenario(input).arrival.earliest,'2027-03-26T22:00:00-04:00');
 input.arrival.from={date:'2027-03-14',time:'02:15'};
 assert.throws(()=>travelerScenario(input),/غير موجودة/);
 input.arrival.from={date:'2027-11-07',time:'01:30'};
 assert.throws(()=>travelerScenario(input),/تتكرر/);
 input.arrival.from.offset='-05:00';
 assert.equal(travelerScenario(input).arrival.earliest,'2027-11-07T01:30:00-05:00');
});
