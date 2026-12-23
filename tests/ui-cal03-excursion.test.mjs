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

// CAL-04, public structural replica only. No real claims or receipt.
function conditionalReturn(){
 const model=excursion(),j=model.journey,day=j.referencePlan.days.at(-1);
 for(const segment of j.travelSegments)Object.assign(segment,{departAt:null,arriveAt:null,durationMinutes:null});
 day.startPlace.name=j.lodging[0].options[0].name;
 day.visits=[];
 day.legs=[{...day.legs[0],toId:day.id+':end',mode:'taxi',durationMinutes:35,departAt:null,arriveAt:null,note:'تحقق من موعد الرحلة'}];
 return model;
}

test('CAL-04 keeps a transfer-only day and all unknown clocks in the draft and reopened model',()=>{
 const model=conditionalReturn(),before=structuredClone(model),{journey}=model;
 const draft=fromDraft({...sample.draft,journey,canApprove:true});
 assert.equal(draft?.canSave,true);
 assert.ok(matchesTrip(model,model.id,null,model.revision,draft.journey));
 const plan=fromTripModel(model).plan;
 const preview=planView(plan,journey),saved=referenceDayView({plan,journey,dayId:'d4'});
 for(const message of [preview.summary,saved.warning])assert.match(message,/خطة تحتاج استكمالًا/);
 for(const view of [preview.days.at(-1),saved]){
  const legs=view.items.filter(item=>item.type==='leg');
  assert.equal(legs.length,1);
  const [leg]=legs;
  assert.match(leg.text??leg.mode,/سيارة أجرة/);
  assert.match(String(leg.text??leg.minutes),/35/);
  assert.match(leg.window,/وقت المغادرة غير محدد.*وقت الوصول غير محدد/);
  assert.doesNotMatch(leg.window,/\d\d:\d\d/);
  assert.match(leg.window,/تحقق من موعد الرحلة/);
 }
 assert.deepEqual(plan.days.map(d=>journeyRows(journey,d.id).length),[2,1,3,1]);
 assert.deepEqual(model,before);
});

test('the server save decision is independent of a missing transfer clock, including partial times',()=>{
 const {journey}=conditionalReturn(),day=journey.referencePlan.days.at(-1);
 day.legs[0].arriveAt='2027-01-25T09:40:00Z';
 for(const canApprove of [false,undefined]){
  const draft=fromDraft({...sample.draft,journey,canApprove});
  assert.equal(draft?.canSave,false);
  const preview=planView(draft.plan,journey);
  assert.doesNotMatch(preview.summary,/قابلة للحفظ/);
  assert.match(preview.days.at(-1).items[0].window,/وقت المغادرة غير محدد.*الوصول .*10:40/);
 }
});

test('missing fields, malformed timestamps and missing duration stay invalid in whole journeys',()=>{
 for(const invalid of [{durationMinutes:null},{durationMinutes:-1},{mode:null},{departAt:undefined},{arriveAt:''},{departAt:'20:20'},{arriveAt:1}]){
  const model=conditionalReturn();
  Object.assign(model.journey.referencePlan.days.at(-1).legs[0],invalid);
  assert.equal(wholePlan(model),null);
  assert.equal(matchesTrip(model,model.id,null),false);
 }
});

test('selected hotel remains visible with partial or unknown clocks, never synthesized from durations',()=>{
 for(const indexes of [[0],[1],[0,1]]){
  const model=conditionalReturn(),{journey}=model;
  const day=journey.referencePlan.days[0];
  for(const i of indexes)Object.assign(day.legs[i],{departAt:null,arriveAt:null});
  const before=structuredClone(journey);
  assert.equal(wholePlan(model),journey.referencePlan);
  assert.ok(matchesTrip(model,model.id,null));
  const draft=planView(journey.referencePlan,journey).days[0];
  const saved=referenceDayView({plan:journey.referencePlan,dayId:day.id,journey});
  for(const view of [draft,saved]){
   assert.deepEqual(view.items.slice(0,3).map(it=>it.type),['leg','leg','visit']);
   for(const i of indexes)assert.match(view.items[i].window,/وقت المغادرة غير محدد.*وقت الوصول غير محدد/);
  }
  assert.deepEqual(journey,before);
 }
});

test('ambiguous, backwards or overlong transfers do not become valid by clearing one hotel clock',()=>{
 for(const mutate of [
  (j,a,b)=>{a.arriveAt=null;b.departAt='2027-01-22T13:15:00+01:00'},
  (j,a,b)=>{a.arriveAt=null;b.departAt=null;a.durationMinutes=50},
  (j,a)=>{a.arriveAt=null;j.lodging[0].chosenOptionId='m1-b'}
 ]){
  const model=conditionalReturn(),j=model.journey;
  mutate(j,...j.referencePlan.days[0].legs);
  assert.equal(wholePlan(model),null);
 }
});
