import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {wholePlan,journeyRows,cityStops} from '../mobile/ui/whole-journey.cjs';
import {fromDraft,fromTripModel,planView} from '../mobile/ui/reference-plan-view.cjs';
import {referenceDayView,referenceActivityView} from '../mobile/ui/reference-day-view.cjs';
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

function views(model,index){
 const {journey}=model,plan=wholePlan(model);
 assert.ok(plan);
 return [planView(plan,journey).days[index],referenceDayView({plan,journey,dayId:plan.days[index].id})];
}

test('visit window is bracketed by main segments exactly once, separately from the night',()=>{
 const model=excursion();
 for(const view of views(model,2)){
  assert.deepEqual(view.items.map(i=>i.id),['main:t2','d3-l1','d3-v1','d3-l2','main:back']);
  assert.match(view.items[0].window,/وقت المغادرة غير محدد/);
 }
 assert.equal(journeyRows(model.journey,'d3',{timeline:true}).length,1);
});

test('a transfer with three explicit unknowns is never zero or an estimate',()=>{
 const model=conditionalReturn(),d=model.journey.referencePlan.days[3];
 Object.assign(d.legs[0],{durationMinutes:null,duration:{basis:'unknown',verification:'unchecked',sourceIds:[],checkedAt:null}});
 for(const view of views(model,3)){
  const [item]=view.items;
  assert.match(item.text??item.mode,/المدة غير محددة/);
  assert.match(item.window,/وقت المغادرة غير محدد.*وقت الوصول غير محدد/);
  assert.doesNotMatch(JSON.stringify(item),/تقديرية|دقيقة|في المكان نفسه/);
 }
 d.legs[0].departAt=d.date+'T09:00:00+01:00';
 for(const view of views(model,3))assert.match(view.items[0].window,/09:00.*وقت الوصول غير محدد/);
 for(const bad of [{durationMinutes:undefined},{toId:'other'},{arriveAt:d.date+'T08:59:00+01:00'}]){
  const copy=structuredClone(model);
  Object.assign(copy.journey.referencePlan.days[3].legs[0],bad);
  assert.equal(wholePlan(copy),null);
 }
});

test('checkout after the excursion preserves both pauses at the same selected base, no extra night',()=>{
 const model=excursion(),j=model.journey,day=j.referencePlan.days[3],group=j.lodging[0];
 j.dayBindings[3].lodgingGroupId=group.id;
 const [a,b]=day.legs,hotel=group.chosenOptionId;
 const leg=(l,id,fromId,toId)=>({...l,id,fromId,toId,departAt:null,arriveAt:null,durationMinutes:10});
 day.legs=[leg(a,'first',a.fromId,hotel),leg(a,'next',hotel,a.toId),leg(b,'back',b.fromId,hotel),leg(b,'last',hotel,b.toId)];
 for(const view of views(model,3)){
  assert.deepEqual(view.items.map(i=>i.id),['first','next','d4-v1','back','last']);
  assert.equal(view.items.filter(i=>i.stop?.includes(group.options[0].name)).length,2);
 }
 assert.match(journeyRows(j,'d4')[0].title,/مبيت الليلة السابقة/);
 assert.equal(cityStops(j).reduce((n,s)=>n+s.nights,0),3);
 j.dayBindings[3].lodgingGroupId=null;
 assert.ok(wholePlan(model));
 assert.match(journeyRows(j,'d4')[0].title,/مبيت الليلة السابقة/);
 group.nights.pop();
 assert.equal(wholePlan(model),null);
});

test('event time and its two legs survive incomplete evidence without implying ticket availability',()=>{
 const model=excursion(),d=model.journey.referencePlan.days[1],v=d.visits[0];
 Object.assign(v,{kind:'event',openingStart:540,openingEnd:1200,price:{amount:50,currency:'EUR'}});
 for(const view of views(model,1)){
  assert.deepEqual(view.items.map(i=>i.id),[d.legs[0].id,v.id,d.legs[1].id]);
  const card=JSON.stringify(view.items[1]);
  assert.match(card,/فعالية مقترحة/);
  assert.match(card,/توفر التذاكر غير مؤكد/);
  assert.match(card,/موعد الفعالية/);
  assert.match(card,/ساعات العمل/);
  assert.doesNotMatch(card,/يفتح|50 EUR/);
 }
 v.dateEvidence.verification='supported';
 const card=JSON.stringify(views(model,1)[0].items[1]);
 assert.doesNotMatch(card,/موعد الفعالية/);
 assert.match(card,/الموقع يحتاج/);
 assert.match(card,/توفر التذاكر غير مؤكد/);
 v.priceEvidence.verification='supported';
 v.hours.verification='conflicting';
 const details=()=>referenceActivityView({plan:model.journey.referencePlan,dayId:d.id,visitId:v.id});
 assert.doesNotMatch(JSON.stringify(details().facts),/50 EUR|09:00/);
 assert.match(details().booking.note,/توفر التذاكر غير مؤكد/);
 v.price.fetchedAt='2027-01-12T10:00:00Z';
 assert.match(JSON.stringify(details().facts),/50 EUR/);
 assert.match(details().booking.note,/توفر التذاكر غير مؤكد/);
});

function fullWindow(){
 const model=excursion(),j=model.journey,d=j.referencePlan.days[2];
 const [,out,back]=j.travelSegments;
 const at=clock=>d.date+'T'+clock+':00+01:00';
 Object.assign(d,{start:540,end:1080});
 Object.assign(out,{departAt:at('09:15'),arriveAt:at('10:10'),durationMinutes:55});
 Object.assign(back,{departAt:at('17:05'),arriveAt:at('17:45'),durationMinutes:40});
 const [a,b]=d.legs;
 a.fromId=out.id+':to';b.toId=back.id+':from';
 d.legs.unshift({...a,id:'station',fromId:d.id+':start',toId:out.id+':from',departAt:at('09:00'),arriveAt:at('09:10'),durationMinutes:10});
 d.legs.push({...b,id:'home',fromId:back.id+':to',toId:d.id+':end',departAt:at('17:45'),arriveAt:at('18:00'),durationMinutes:15});
 return model;
}
test('full window weaves four station transfers and both main segments around the visit',()=>{
 const model=fullWindow(),before=structuredClone(model);
 for(const view of views(model,2)){
  assert.deepEqual(view.items.map(i=>i.id),['station','main:t2','d3-l1','d3-v1','d3-l2','main:back','home']);
  assert.match(view.items[1].window,/توقيت تقديري[\s\S]*09:15[\s\S]*10:10/);
  assert.match(view.items[5].window,/17:05[\s\S]*17:45/);
  assert.match(view.items[0].text??view.items[0].to,/محطة مدريد/);
  assert.match(view.items[2].text??view.items[2].from,/محطة إشبيلية/);
 }
 assert.equal(fromDraft({...sample.draft,journey:model.journey,canApprove:false}).canSave,false);
 assert.deepEqual(model,before);
});
test('station identities cannot be inferred from equal names, reversed order or overlapping travel',()=>{
 for(const change of [
  d=>{d.legs[1].fromId='back:from'},
  d=>{d.legs[0].toId='محطة مدريد الاصطناعية'},
  d=>{d.legs[0].arriveAt=d.date+'T09:16:00+01:00'},
  d=>{d.legs.at(-1).departAt=d.date+'T17:44:00+01:00'},
  d=>{d.legs.splice(2,1)},
  d=>{d.legs.reverse()},
  d=>{d.legs[2].id=d.legs[0].id},
  d=>{d.visits[0].start=745}
 ]){
  const model=fullWindow();change(model.journey.referencePlan.days[2]);
  assert.equal(wholePlan(model),null);
 }
});

test('only the server may turn a station reference in a name into a segment endpoint',()=>{
 const model=fullWindow(),j=model.journey,day=j.referencePlan.days[2];
 const [,out,back]=j.travelSegments;
 out.fromPlace.name='محطة تجريبية (station-A)';
 back.toPlace.name=out.fromPlace.name;
 out.toPlace.name='محطة تجريبية (station-B)';
 back.fromPlace.name=out.toPlace.name;
 const [first,inbound,outbound,last]=day.legs;
 for(const view of views(model,2)){
  const [approach,train,arrival,,returnLeg,returnTrain,finish]=view.items;
  assert.match(approach.text??approach.to,/station-A/);
  assert.match(train.window,/station-A.*station-B/);
  assert.match(arrival.text??arrival.from,/station-B/);
  assert.match(returnLeg.text??returnLeg.to,/station-B/);
  assert.match(returnTrain.window,/station-B.*station-A/);
  assert.match(finish.text??finish.from,/station-A/);
 }
 first.toId='station-A';
 last.fromId='station-A';
 inbound.fromId='station-B';
 outbound.toId='station-B';
 const before=structuredClone(j);
 assert.equal(fromDraft({...sample.draft,journey:j,canApprove:true}),null);
 assert.equal(fromTripModel(model),null);
 assert.equal(matchesTrip(model,model.id,null),false);
 assert.deepEqual(j,before);
});
