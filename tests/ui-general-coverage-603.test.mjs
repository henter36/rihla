import {test} from 'node:test';
import assert from 'node:assert/strict';
import {journeyRows,cityStops} from '../mobile/ui/whole-journey.cjs';
import {fromDraft,planView} from '../mobile/ui/reference-plan-view.cjs';
import {referenceDayView} from '../mobile/ui/reference-day-view.cjs';
import {stagesView} from '../mobile/ui/view-models.cjs';
import {modelDetails} from '../mobile/scripts/general-model-details.mjs';
import coverage from '../mobile/ui/plan-coverage.cjs';

process.env.EXPO_PUBLIC_RIHLA_APP_MODE='traveler-general';
function sample(){
 const dates=['2027-03-29','2027-03-31'];
 const days=dates.map((date,i)=>({id:'day'+i,date,city:'city'+i,zone:'Europe/Paris',visits:[],legs:[],
  preliminaryOptions:[],start:600,end:840}));
 const segment={role:'intercity',id:'s',fromStopId:'a',toStopId:'b',mode:null,departAt:null,arriveAt:null,durationMinutes:null};
 const lodging=[{id:'g',stopId:'b',nights:['2027-03-30'],chosenOptionId:null,options:[{id:'r',name:'Room description',
  identity:{citations:[{url:'https://hotel.example/room'}]}}]}];
 return {version:'general-v4',bookingExecuted:false,estimatedTotalCost:null,startDate:dates[0],endDate:dates[1],
  pendingTravelDates:['2027-03-30'],windows:{},stops:[{id:'a',city:'city0',departureDate:'2027-03-30'},
   {id:'b',city:'city1',arrivalDate:'2027-03-30'}],intercity:[segment],outbound:{stopId:'a',segment:null},
  return:{stopId:'b',segment:null},lodging,dayBindings:days.map((day,i)=>({dayId:day.id,stopId:i?'b':'a',lodgingGroupId:null})),
  referencePlan:{days,strategy:'reference_model',readiness:'conditional'}};
}
test('missing date stays visible before and after saving without adding a day or changing approval',()=>{
 const journey=sample(),original=structuredClone(journey);
 const draft={journey,bookingExecuted:false,status:'itinerary_draft',trip:{revision:1}};
 const {plan,canSave}=fromDraft({...draft,canApprove:true});
 assert.ok(canSave);
 assert.equal(fromDraft({...draft,canApprove:false}).canSave,false);
 const view=planView(plan,journey);
 assert.match(view.summary,/30 مارس 2027/);
 assert.equal(view.days.length,2);
 assert.match(referenceDayView({plan,journey,dayId:'day1'}).warning,/30 مارس 2027/);
 assert.deepEqual(journey,original);
});
test('only explicit overnight data appears on an unscheduled date, including room and source',()=>{
 const j=sample();
 const rows=journeyRows(j,'day0');
 assert.match(JSON.stringify(rows),/Room description/);
 assert.ok(modelDetails({days:j.referencePlan.days,journey:j}).flatMap(d=>d.entries).some(e=>e.sources.includes('https://hotel.example/room')));
 assert.equal(cityStops(j)[1].nights,1);
 const travel=JSON.stringify(journeyRows(j,'day1'));
 assert.match(travel,/المغادرة غير محدد/);
 assert.match(travel,/الوصول غير محدد/);
 assert.match(travel,/30 مارس 2027/);
 assert.doesNotMatch(travel,/00:00/);
 j.lodging=[];
 assert.doesNotMatch(JSON.stringify(journeyRows(j,'day0')),/Room description/);
});
test('requested civil dates count once and exclude a later return and repeated local dates',()=>{
 const j=sample();
 j.pendingTravelDates=[];
 j.referencePlan.days.push({...j.referencePlan.days[0],id:'extra'},{id:'home',date:'2027-04-01'});
 const {missing,progress}=coverage(j);
 assert.deepEqual(missing,['2027-03-30']);
 assert.deepEqual(progress,{done:2,total:3});
 const [plan]=stagesView({kind:'private_reference_trip',stages:{plan:progress}});
 assert.notEqual(plan.state,'done');
 assert.match(plan.caption,/غير مكتمل/);
 j.referencePlan.days.push({date:'2027-03-30'});
 assert.deepEqual(coverage(j).missing,[]);
});
