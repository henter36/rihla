import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {wholePlan,journeyRows,cityStops} from '../mobile/ui/whole-journey.cjs';
import {fromDraft,fromTripModel,planView} from '../mobile/ui/reference-plan-view.cjs';
import {referenceDayView} from '../mobile/ui/reference-day-view.cjs';
import {matchesTrip} from '../mobile/ui/program-refresh.cjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8').replaceAll('2026-12-','2027-01-'));
function excursion(){
 const model=structuredClone(sample.saved),j=model.journey;
 const [base,away]=j.stops,[,out,flight]=j.travelSegments;
 const days=j.referencePlan.days;
 base.departureDate=away.departureDate;
 away.departureDate=away.arrivalDate;
 days[3].city=base.city;
 j.dayBindings[3].stopId=base.id;
 j.lodging.pop();
 j.lodging[0].nights.push(away.arrivalDate);
 j.dayBindings[2].lodgingGroupId=j.lodging[0].id;
 flight.fromStopId=base.id;
 Object.assign(out,{departAt:null,arriveAt:null,durationMinutes:null});
 j.travelSegments.splice(2,0,{...out,id:'back',fromStopId:away.id,toStopId:base.id,fromPlace:out.toPlace,toPlace:out.fromPlace});
 const first=days[0].legs[0],hotel=j.lodging[0].chosenOptionId;
 days[0].legs.splice(1,0,{...first,id:'via',fromId:hotel,departAt:'2027-01-22T13:40:00+01:00',durationMinutes:20});
 Object.assign(first,{toId:hotel,arriveAt:'2027-01-22T13:30:00+01:00',durationMinutes:30});
 return model;
}

test('CAL-03 draft and saved journey keep both trains on the excursion date and the night at the base',()=>{
 const model=excursion(),before=structuredClone(model);
 const draft=fromDraft({...sample.draft,journey:model.journey,canApprove:false});
 assert.equal(draft?.canSave,false);
 assert.ok(matchesTrip(model,model.id,null,model.revision,draft.journey));
 for(const {journey:j} of [draft,fromTripModel(model)]){
  const rows=journeyRows(j,'d3');
  assert.equal(rows.length,3);
  assert.match(rows[0].title,/الذهاب إلى Sevilla/);
  assert.match(rows[1].title,/العودة إلى Madrid/);
  assert.match(rows[0].lines[0],/مدريد.*إشبيلية/);
  assert.match(rows[1].lines[0],/إشبيلية.*مدريد/);
  for(const r of rows.slice(0,2))assert.match(r.lines[0],/وقت المغادرة غير محدد/);
  assert.match(rows[2].title,/Madrid/);
  assert.match(rows[2].lines[0],/مبيت مدريد/);
  assert.equal(journeyRows(j,'d4').length,1);
  assert.deepEqual(cityStops(j).map(r=>r.nights),[3,0,0]);
  assert.equal(cityStops(j)[0].returnNight,3);
  assert.equal(cityStops(j)[1].overnightCity,'Madrid');
 }
 assert.deepEqual(model,before);
});

test('the two hotel legs appear once before the first visit in both views without adding an activity',()=>{
 const {journey}=excursion(),plan=journey.referencePlan;
 const draft=planView(plan,journey).days[0],saved=referenceDayView({plan,journey,dayId:'d1'});
 for(const view of [draft,saved]){
  assert.deepEqual(view.items.slice(0,4).map(i=>i.type),['leg','leg','visit','leg']);
  assert.deepEqual(view.items.filter(i=>i.type==='leg').map(i=>i.id),['d1-l1','via','d1-l2']);
  assert.equal(view.items.filter(i=>i.type==='visit').length,1);
 }
 assert.match(draft.items[0].text,/مبيت مدريد/);
 assert.equal(saved.items[0].to,journey.lodging[0].options[0].name);
 assert.equal(saved.items[1].from,saved.items[0].to);
});

test('no inferred return, lodging, day or city from a broken excursion',()=>{
 for(const change of [
  j=>j.travelSegments.splice(2,1),j=>{j.travelSegments[2].toStopId='origin'},
  j=>{j.travelSegments[2].role='return'},j=>{j.travelSegments[3].fromStopId='sevilla'},
  j=>{j.stops[1].departureDate=j.endDate},j=>{j.dayBindings[2].lodgingGroupId=null},
  j=>{j.travelSegments[1].departAt='2027-01-25T10:00:00+01:00'},
  j=>{j.referencePlan.days[2].city='Madrid'},j=>{j.lodging[0].stopId='sevilla'},
  j=>{j.referencePlan.days[0].legs[1].fromId='other'},
  j=>{j.referencePlan.days[0].legs[1].departAt='2027-01-22T13:15:00+01:00'},
  j=>{j.referencePlan.days[0].legs.push({...j.referencePlan.days[0].legs[1],id:'duplicate'})},
  j=>{j.lodging[0].chosenOptionId='m1-b'}
 ]){
  const model=excursion();change(model.journey);
  assert.equal(wholePlan(model),null);
  assert.equal(matchesTrip(model,model.id,null),false);
 }
});
