import test from 'node:test';
import assert from 'node:assert/strict';
import {calibrationTestClaims} from './helpers/traveler-calibration-cases.mjs';
import {planView,fromDraft,fromTripModel} from '../mobile/ui/reference-plan-view.cjs';
import {referenceDayView} from '../mobile/ui/reference-day-view.cjs';
import {wholePlan,journeyRows,cityStops} from '../mobile/ui/whole-journey.cjs';
import {matchesTrip} from '../mobile/ui/program-refresh.cjs';

function sample(){
 const {days,journey}=calibrationTestClaims('CPT-CAL-05-20270215');
 Object.assign(journey,{version:2,bookingExecuted:false,referencePlan:{version:2,strategy:'reference_model',days,sources:[]}});
 const hotel=journey.lodging[0].chosenOptionId;
 for(const t of journey.travelSegments)Object.assign(t,{departAt:null,arriveAt:null});
 const mid=days[3],last=days[5];
 const leg=(d,id,fromId,toId,start,end,durationMinutes)=>({...d.legs[0],id,fromId,toId,mode:'car',durationMinutes,
  departAt:d.date+'T'+start+':00+02:00',arriveAt:d.date+'T'+end+':00+02:00'});
 mid.visits.push({...structuredClone(mid.visits[0]),id:'next',start:885});
 mid.legs.splice(1,1,leg(mid,'a',mid.visits[0].id,hotel,'11:55','12:40',45),
  leg(mid,'b',hotel,'next','14:15','14:30',15),leg(mid,'c','next','d4:end','15:50','16:00',10));
 last.visits[0].durationMinutes=40;
 last.legs.splice(1,1,leg(last,'e',last.visits[0].id,hotel,'10:40','11:00',20),
  leg(last,'f',hotel,'d6:end','13:30','14:30',60));
 return {kind:'private_reference_trip',id:'trip',revision:2,journey};
}
function views(model,index){
 const {journey}=model,plan=journey.referencePlan,day=plan.days[index];
 return [planView(plan,journey).days[index],referenceDayView({plan,journey,dayId:day.id})];
}
test('midday rest and departure stop retain every leg, without another night or visit',()=>{
 const model=sample(),{journey}=model,before=structuredClone(journey);
 const draft=fromDraft({status:'itinerary_draft',bookingExecuted:false,trip:{revision:1},canApprove:true,journey});
 assert.ok(draft?.canSave&&fromTripModel(model));
 assert.ok(matchesTrip(model,model.id,null,2,draft.journey));
 for(const [i,expected,pattern] of [[3,['d4-l1','d4-v1','a','b','next','c'],/12:40.*14:15.*95 دقيقة/],
  [5,['d6-l1','d6-v1','e','f'],/11:00.*13:30.*150 دقيقة/]]){
  for(const view of views(model,i)){
   const rows=view.items.filter(it=>['visit','leg'].includes(it.type));
   assert.deepEqual(rows.map(it=>it.id),expected);
   assert.match(rows[2].stop,pattern);
   assert.match(rows[2].stop,/مبيت اصطناعي/);
  }
 }
 assert.equal(journeyRows(journey,'d6').length,1);
 assert.deepEqual(journey,before);
});
test('two occurrences of the same selected place keep distinct incoming and outgoing legs',()=>{
 const model=sample(),d=model.journey.referencePlan.days[3];
 const [first,a,b,c]=d.legs;
 d.legs.splice(3,1,{...c,toId:a.toId},{...b,id:'again',toId:'d4:end',departAt:null,arriveAt:null});
 assert.ok(wholePlan(model));
 for(const v of views(model,3)){
  const legs=v.items.filter(it=>it.type==='leg');
  assert.deepEqual(legs.map(l=>l.id),[first.id,'a','b','c','again']);
  assert.match(legs[1].stop,/95 دقيقة/);
  assert.match(legs[3].stop,/16:00.*المغادرة غير محدد/);
  assert.doesNotMatch(legs[3].stop,/دقيقة|14:15/);
  assert.match(legs[4].window,/وقت المغادرة غير محدد.*وقت الوصول غير محدد/);
 }
});
test('no guessed hotel for an unchosen option, stale night, broken chain or overlapping legs',()=>{
 for(const change of [
  (j,d)=>{d.legs[1].toId=d.legs[2].fromId=j.lodging[0].options[1].id},
  j=>{j.lodging[0].nights.pop();j.dayBindings[4].lodgingGroupId=null},
  (j,d)=>{d.legs[2].fromId='other'},
  (j,d)=>{d.legs[2].departAt=d.date+'T10:55:00+02:00'},
  (j,d)=>{d.legs[2].id=d.legs[1].id}
 ]){
  const model=sample(),j=model.journey;
  change(j,j.referencePlan.days[5]);
  assert.equal(wholePlan(model),null);
 }
});

test('changing hotels within a city keeps both pauses between the same visits',()=>{
 const model=sample(),j=model.journey,day=j.referencePlan.days[3];
 const previous=j.lodging[0],tonight=structuredClone(previous);
 tonight.id='next-hotel';
 tonight.nights=previous.nights.splice(3);
 tonight.options=[{...tonight.options[0],id:'new-choice',name:'المبيت الثاني'}];
 tonight.chosenOptionId=tonight.options[0].id;
 j.lodging.push(tonight);
 for(const index of [3,4])j.dayBindings[index].lodgingGroupId=tonight.id;
 for(const l of j.referencePlan.days[5].legs){
  if(l.toId===previous.chosenOptionId)l.toId=tonight.chosenOptionId;
  if(l.fromId===previous.chosenOptionId)l.fromId=tonight.chosenOptionId;
 }
 const b=day.legs[2];
 day.legs.splice(2,0,{...b,id:'between',toId:tonight.chosenOptionId,
  departAt:day.date+'T13:00:00+02:00',arriveAt:day.date+'T13:15:00+02:00'});
 b.fromId=tonight.chosenOptionId;
 assert.ok(wholePlan(model));
 for(const view of views(model,3)){
  const rows=view.items.filter(i=>i.type==='leg');
  assert.deepEqual(rows.map(i=>i.id),['d4-l1','a','between','b','c']);
  assert.match(rows[1].stop,/مبيت اصطناعي.*20 دقيقة/);
  assert.match(rows[2].stop,/المبيت الثاني.*60 دقيقة/);
 }
});

test('arrival and departure without visits distinguish day bounds from transfer times',()=>{
 for(const index of [0,5]){
  const model=sample(),day=model.journey.referencePlan.days[index];
  day.visits=[];
  const leg={...day.legs[0],toId:day.id+':end'};
  if(index===5)Object.assign(leg,{departAt:null,arriveAt:null});
  day.legs=[leg];
  const before=structuredClone(model);
  assert.ok(wholePlan(model));
  const [draft,saved]=views(model,index);
  assert.equal(draft.transferLabel,'انتقال واحد بلا زيارات');
  assert.match(saved.summary,/^انتقال واحد بلا زيارات · نطاق اليوم/);
  assert.equal(draft.start,day.startPlace.name);
  assert.equal(draft.end,day.endPlace.name);
  const [row]=saved.items;
  assert.equal(row.from,draft.start);
  assert.equal(row.to,draft.end);
  assert.equal(row.minutes,leg.durationMinutes);
  assert.equal(row.window,draft.items[0].window);
  if(index===5){
   assert.match(row.window,/وقت المغادرة غير محدد.*وقت الوصول غير محدد/);
   assert.doesNotMatch(row.window,/\d\d:\d\d/);
  }else assert.match(row.window,/12:30.*12:45/);
  assert.deepEqual(model,before);
 }
});
test('a return to the same hotel during a visit day is a pause, not a transfer-only day',()=>{
 const model=sample(),day=model.journey.referencePlan.days[3];
 assert.equal(day.startPlace.name,day.endPlace.name);
 const [draft,saved]=views(model,3);
 assert.equal(draft.transferLabel,undefined);
 assert.doesNotMatch(saved.summary,/بلا زيارات/);
 assert.equal(saved.items.filter(item=>item.stop).length,1);
 assert.equal(saved.items.filter(item=>item.type==='visit').length,2);
 day.visits=[];
 day.legs=[];
 const [emptyDraft,emptySaved]=views(model,3);
 assert.equal(emptyDraft.transferLabel,undefined);
 assert.match(emptySaved.summary,/لا أنشطة/);
});

function checkout(){
 const {days,journey}=calibrationTestClaims('PAR-CAL-06-20270202');
 Object.assign(journey,{version:2,bookingExecuted:false,referencePlan:{version:2,strategy:'reference_model',days,sources:[]}});
 journey.dayBindings.at(-1).lodgingGroupId=journey.lodging[0].id;
 Object.assign(days.at(-1).legs.at(-1),{mode:'rail',durationMinutes:90,departAt:null,arriveAt:null,
  note:'عودة إلى المبيت واستلام الأمتعة ثم القطار إلى المطار'});
 return {kind:'private_reference_trip',id:'trip',revision:2,journey};
}
test('checkout is a previous stay, not an extra night or a published train duration',()=>{
 const model=checkout(),{journey:j}=model,original=structuredClone(model);
 const draft=fromDraft({status:'itinerary_draft',bookingExecuted:false,trip:{revision:1},canApprove:true,journey:j});
 assert.ok(draft?.canSave&&fromTripModel(model));
 assert.deepEqual(cityStops(j).map(s=>s.nights),[4]);
 const day=j.referencePlan.days.at(-1);
 const rows=journeyRows(j,day.id);
 assert.equal(rows.filter(r=>r.title.includes('مبيت الليلة السابقة')).length,1);
 assert.ok(rows.some(r=>r.lines.includes(j.lodging[0].options[0].name)));
 assert.ok(!rows.some(r=>r.title.includes('لهذه الليلة')));
 for(const view of views(model,4)){
  const last=view.items.filter(i=>i.type==='leg').at(-1);
  assert.match(last.text??last.mode,/إجمالي الانتقال/);
  assert.match(last.window,/وقت المغادرة غير محدد.*وقت الوصول غير محدد.*استلام الأمتعة/);
  assert.match(last.window,/قطار/);
  assert.ok(last.minutes===90||last.text.includes('90 دقيقة'));
 }
 assert.deepEqual(model,original);
});
test('checkout cannot borrow an unselected, ambiguous or unrelated lodging group',()=>{
 for(const change of [
  (j,g)=>{g.chosenOptionId=null},
  (j,g)=>{g.nights.pop()},
  (j,g)=>{g.stopId='another'},
  (j,g)=>{j.lodging.push(structuredClone(g))},
  j=>{j.dayBindings.at(-1).lodgingGroupId='wrong'},
  j=>{j.referencePlan.days.at(-1).startPlace.name='مكان آخر'},
  j=>{j.dayBindings.at(-2).lodgingGroupId=null}
 ]){
  const model=checkout(),j=model.journey;
  change(j,j.lodging[0]);
  assert.equal(wholePlan(model),null);
 }
});
test('a checkout day can start elsewhere and stop at the chosen hotel for bags',()=>{
 const model=checkout(),j=model.journey,day=j.referencePlan.days.at(-1);
 const hotel=j.lodging[0].chosenOptionId,last=day.legs.at(-1);
 day.startPlace.name='مكان آخر';
 day.legs.splice(1,1,{...last,id:'bags-in',toId:hotel,durationMinutes:15},
  {...last,id:'bags-out',fromId:hotel});
 assert.ok(wholePlan(model));
 assert.deepEqual(cityStops(j).map(s=>s.nights),[4]);
 assert.ok(journeyRows(j,day.id).some(r=>r.title.includes('مبيت الليلة السابقة')));
});
