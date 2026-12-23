import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {projectWholeReferenceJourney} from '../server/reference-whole-journey-projection.mjs';
import {prepareWholeReferenceDraft,prepareWholeReferenceTripRecord,readWholeReferenceTripRecord} from '../server/reference-whole-journey-snapshot.mjs';
import {rawPlan,response,ex} from './helpers/reference-whole-model-fixture.mjs';

const context={input:ex.input,ownedAppointments:[]};
const project=(raw,settings={})=>projectWholeReferenceJourney({response:response(raw),...context,...settings});
function aliases(){
 const raw=rawPlan();
 raw.days[0].legs.at(-1).toId='m1-a';
 raw.days[1].legs[0].fromId='m1-a';
 raw.days[1].legs.at(-1).toId='m1-a';
 raw.days[3].legs[0].fromId='s1-a';
 return raw;
}
function draft(raw){
 const before=structuredClone(raw),result=project(raw);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues??[]));
 assert.deepEqual(raw,before);
 return result.journey;
}
test('selected lodging identifiers at night-bound day ends and next morning starts normalize exactly, including checkout',()=>{
 const raw=aliases();
 assert.deepEqual(draft(raw),ex.draft.journey);
 assert.equal(project(raw,{legacyDaily:true}).status,'review_needed');
});
test('combined arrival through selected lodging and return to the same hotel retains all three legs',()=>{
 const raw=aliases(),day=raw.days[0],first=day.legs[0];
 const outgoing={...first,id:'hotel-to-visit',fromId:'m1-a',departAt:null,arriveAt:null,durationMinutes:30};
 Object.assign(first,{fromId:'start',toId:'m1-a',departAt:null,arriveAt:null,durationMinutes:30});
 day.legs.splice(1,0,outgoing);
 const actual=draft(raw).referencePlan.days[0];
 assert.deepEqual(actual.legs.map(l=>[l.fromId,l.toId,l.durationMinutes,l.departAt,l.arriveAt]),[
  ['d1:start','m1-a',30,null,null],['m1-a','d1-v1',30,null,null],
  ['d1-v1','d1:end',30,day.legs[2].departAt,day.legs[2].arriveAt]]);
});
test('hotel boundary with one or both timestamps unknown survives planning save and readback',()=>{
 const raw=aliases(),first=raw.days[1].legs[0],last=raw.days[1].legs.at(-1);
 first.departAt=null;last.departAt=null;last.arriveAt=null;
 const journey=draft(raw),{id,revision}=ex.draft.trip;
 const storedBody=JSON.stringify(prepareWholeReferenceDraft({tripId:id,revision,journey,context}));
 const saved=prepareWholeReferenceTripRecord({storedBody,expectedFingerprint:createHash('sha256').update(storedBody).digest('hex'),
  approval:{saveMode:'planning',baseRevision:revision,acceptTentativeActivities:true},context});
 assert.deepEqual(readWholeReferenceTripRecord(saved).trip.journey,journey);
 const day=journey.referencePlan.days[1];assert.equal(day.legs[0].departAt,null);
 assert.equal(day.legs.at(-1).departAt,null);assert.equal(day.legs.at(-1).arriveAt,null);
});
test('hotel alias cannot replace a different place, an unselected hotel, or an unbound night',()=>{
 const variants=[
  r=>{r.days[1].startPlace.name='Unknown airport'},
  r=>{r.days[0].endPlace.name='Another hotel'},
  r=>{r.journey.lodging[0].chosenOptionId='m1-b'},
  r=>{r.days[0].endPlace.address='Wrong address';r.journey.lodging[0].options[0].address='Actual address'},
  r=>{r.journey.dayBindings[0].lodgingGroupId=null},
  r=>{r.days[3].legs[0].fromId='m1-a'},
  r=>{r.days[3].legs.at(-1).toId='s1-a'},
  r=>{r.days[0].legs[0].fromId='m1-a'}
 ];
 for(const mutate of variants){
  const raw=aliases();mutate(raw);
  const result=project(raw);
  assert.equal(result.status,'review_needed');
  assert.ok(result.issues.some(i=>i.code==='LEG_ADJACENCY_REVIEW'),JSON.stringify(result.issues));
 }
});
test('duplicate boundary, colliding identifier or genuine timing conflict is not accepted',()=>{
 const variants=[
  r=>{const d=r.days[1];d.legs.push({...d.legs[0],id:'duplicate-start',fromId:'d2:start'})},
  r=>{const d=r.days[0];d.legs.push({...d.legs.at(-1),id:'duplicate-end',toId:'end'})},
  r=>{r.journey.lodging[1].options[1].id='m1-a'},
  r=>{r.days[1].legs[0].durationMinutes=500;r.days[1].legs[0].departAt=null;r.days[1].legs[0].arriveAt=null}
 ];
 for(const mutate of variants){const raw=aliases();mutate(raw);assert.equal(project(raw).status,'review_needed')}
});
