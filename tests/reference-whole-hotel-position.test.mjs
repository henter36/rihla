import test from 'node:test';
import assert from 'node:assert/strict';
import {calibrationCase,calibrationRunIds} from '../server/reference-whole-calibration-cases.mjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {projectWholeReferenceJourney} from '../server/reference-whole-journey-projection.mjs';
import {response} from './helpers/reference-whole-model-fixture.mjs';
import {calibrationTestClaims} from './helpers/traveler-calibration-cases.mjs';
import {intermediateCapeTownClaims,capeTownRun} from './helpers/intermediate-cape-town.mjs';

function project(raw,run){
 const {input}=calibrationCase(run),{ownedAppointments}=referenceWholeInput(input);
 return projectWholeReferenceJourney({response:response(raw),input,ownedAppointments});
}
function transferOnly(raw,index,arrival,partial){
 const day=raw.days[index],hotel=raw.journey.lodging[0].chosenOptionId;
 assert.ok(day.visits.every(v=>v.kind!=='protected'));
 const leg=arrival?day.legs[0]:day.legs.at(-1);
 day.visits=[];day.legs=[{...leg,fromId:arrival?'start':hotel,toId:arrival?hotel:'end',
  departAt:partial?null:leg.departAt,arriveAt:partial?null:leg.arriveAt}];
 return day;
}
function accepted(raw,run,day,expected){
 const before=structuredClone(raw),result=project(raw,run);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues??[]));
 const actual=result.journey.referencePlan.days.find(d=>d.id===day.id);
 assert.deepEqual(actual.legs.map(l=>[l.id,l.fromId,l.toId,l.departAt,l.arriveAt,l.durationMinutes]),
  day.legs.map((l,i)=>[l.id,...expected[i],l.departAt,l.arriveAt,l.durationMinutes]));
 assert.deepEqual(actual.visits.map(v=>v.id),day.visits.map(v=>v.id));
 const protectedVisits=days=>days.flatMap(d=>d.visits.filter(v=>v.kind==='protected').map(v=>[v.id,v.start,v.durationMinutes]));
 assert.deepEqual(protectedVisits(result.journey.referencePlan.days),protectedVisits(raw.days));
 assert.deepEqual(raw,before);
}
for(const run of calibrationRunIds.slice(1)){
 for(const partial of [false,true]){
  test(run+' selected hotel arrival and no visits '+(partial?'unknown':'known')+' times',()=>{
   const raw=calibrationTestClaims(run),day=transferOnly(raw,0,true,partial);
   accepted(raw,run,day,[[day.id+':start',day.id+':end']]);
  });
  test(run+' prior hotel checkout and no visits '+(partial?'unknown':'known')+' times',()=>{
   const raw=calibrationTestClaims(run),index=raw.journey.dayBindings.findIndex(b=>b.lodgingGroupId===null&&b.stopId!=='origin');
   const day=transferOnly(raw,index,false,partial);
   accepted(raw,run,day,[[day.id+':start',day.id+':end']]);
  });
 }
}
function repeatedHotel(){
 const raw=intermediateCapeTownClaims(),day=raw.days[3],hotel=raw.journey.lodging[0].chosenOptionId;
 day.legs.pop();day.legs[0].fromId=hotel;
 return {raw,day,hotel};
}
for(const partial of [false,true]){
 test('hotel at both boundaries and an independent intermediate occurrence '+(partial?'unknown':'known')+' times',()=>{
  const {raw,day,hotel}=repeatedHotel();
  if(partial)for(const leg of day.legs){leg.departAt=null;leg.arriveAt=null}
  accepted(raw,capeTownRun,day,[[day.id+':start',day.visits[0].id],[day.visits[0].id,hotel],
   [hotel,day.visits[1].id],[day.visits[1].id,day.id+':end']]);
 });
}
test('positional aliases cannot conceal an actual self-loop, unlinked chain, competing boundary or wrong hotel',()=>{
 const mutations=[
  ({day,hotel})=>{day.legs[0].toId=hotel},
  ({day})=>{day.legs[2].fromId='unknown'},
  ({day})=>{day.legs.push({...day.legs[0],id:'competitor',fromId:day.id+':start'})},
  ({day})=>{day.legs.push({...day.legs.at(-1),id:'competitor',toId:'end'})},
  ({day})=>{day.startPlace.name='Unrelated place'},
  ({day})=>{day.endPlace.name='Unrelated place'},
  ({raw})=>{raw.journey.lodging[0].chosenOptionId=raw.journey.lodging[0].options[1].id},
  ({day})=>{day.legs[2].departAt='2027-02-18T12:30:00+02:00';day.legs[2].arriveAt='2027-02-18T12:45:00+02:00'},
  ({day})=>{day.legs[2].durationMinutes=null},
 ];
 for(const mutate of mutations){const data=repeatedHotel();mutate(data);assert.equal(project(data.raw,capeTownRun).status,'review_needed')}
});
test('a no-visit hotel self-loop is not converted into a made-up transfer',()=>{
 const raw=calibrationTestClaims(capeTownRun),day=raw.days[1],hotel=raw.journey.lodging[0].chosenOptionId;
 day.visits=[];day.legs=[{...day.legs[0],fromId:hotel,toId:hotel}];
 assert.equal(project(raw,capeTownRun).status,'review_needed');
});
