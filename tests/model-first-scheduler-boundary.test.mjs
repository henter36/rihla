// #485 — exercise current component boundaries; this is not a live model,
// a new planner, or an HTTP contract. All dates, places and prices are synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {projectUnverifiedReferenceDraft} from '../server/reference-draft-projection.mjs';
import {inspectReferenceSchedule} from '../server/reference-plan-schedule-diagnostics.mjs';
import {inspectReferenceProtected} from '../server/reference-plan-protected-diagnostics.mjs';
import {scheduleFlexibleCards} from '../server/research-scheduling.mjs';

const estimate={basis:'model_estimate',citations:[]};
const unknown={basis:'unknown',citations:[]};
const place=name=>({name,address:'Synthetic address '+name,identity:unknown,location:unknown});
const local=(date,clock)=>date+'T'+clock+':00+01:00';
const visit=(id,start,protectedActivityId=null)=>({
 id,title:'Visit '+id,kind:protectedActivityId?'protected':'place',protectedActivityId,
 place:place(id),start,durationMinutes:60,duration:estimate,dateEvidence:unknown,hours:unknown,
 openingStart:null,openingEnd:null,price:null,priceEvidence:unknown,availability:'unknown',
 availabilityEvidence:unknown,summary:{text:'Synthetic visit',fact:unknown},note:null
});
const leg=(id,date,fromId,toId,depart,arrive,durationMinutes)=>({
 id,fromId,toId,mode:'walk',departAt:local(date,depart),arriveAt:local(date,arrive),
 durationMinutes,duration:estimate,note:null
});
function modelPlan(){
 const days=Array.from({length:5},(_,i)=>{
  const id='d'+(i+1),date='2026-12-'+(26+i);
  const first=visit(id+'-a',600,i===0?'owned-1':null),last=visit(id+'-b',900);
  return {id,date,zone:'Europe/Paris',city:'Synthetic city',start:540,end:1140,
   startPlace:place('Lodging'),endPlace:place('Lodging'),visits:[first,last],
   legs:[leg(id+'-first',date,id+':start',first.id,'09:00','09:30',30),
    leg(id+'-middle',date,first.id,last.id,'11:00','11:15',15),
    leg(id+'-last',date,last.id,id+':end','16:00','16:30',30)],
   preliminaryOptions:[],freeTimeNote:null};
 });
 return {result:'plan',schemaVersion:1,days,question:null};
}
function ownedAppointments(plan){
 const [day]=plan.days,[v]=day.visits;
 return [{id:v.protectedActivityId,date:day.date,zone:day.zone,title:v.title,place:v.place.name,start:v.start,durationMinutes:v.durationMinutes}];
}
const timing=plan=>plan.days.map(d=>({date:d.date,visits:d.visits.map(v=>[v.id,v.start,v.durationMinutes]),
 legs:d.legs.map(l=>[l.id,l.fromId,l.toId,l.departAt,l.arriveAt,l.durationMinutes,l.mode]),end:d.endPlace.name}));
function candidate(id,date,start,end){
 return {id,name:'Synthetic '+id,place:'Venue '+id,calendar:{type:'range',eligibleDates:[date],
  openingStart:start,openingEnd:end,visitMinutes:60,warnings:[]}};
}
// This mapping is test preparation only, not a production conversion or an
// assertion that an unchecked opening window was verified. Preserve the
// proposed visits as anchors for a deliberately requested local repair.
function anchoredDay(day){
 return {id:day.id,date:day.date,start:day.start,end:day.end,activities:day.visits.map(v=>({
  id:v.id,title:v.title,place:v.place.name,start:v.start,duration:v.durationMinutes,
  earliest:v.start,latest:v.start+v.durationMinutes,fixed:true
 }))};
}

test('five-day direct model plan reaches draft with its original timing and protected appointment',()=>{
 const original=modelPlan(),before=structuredClone(original),owned=ownedAppointments(original);
 assert.deepEqual(inspectReferenceSchedule(original),[]);
 assert.deepEqual(inspectReferenceProtected(original,owned),[]);
 const {status,plan}=projectUnverifiedReferenceDraft(original);
 assert.equal(status,'reference_draft');
 assert.equal(plan.readiness,'conditional');
 assert.deepEqual(timing(plan),timing(original));
 assert.deepEqual(inspectReferenceSchedule(plan),[]);
 assert.deepEqual(inspectReferenceProtected(plan,owned),[]);
 assert.deepEqual(original,before);
 assert.ok(plan.days.every(day=>day.visits.every(v=>v.availability==='unknown')));
});

test('explicit scheduler repair adds only a feasible gap candidate while direct five-day plan remains intact',()=>{
 const original=modelPlan(),before=structuredClone(original),owned=ownedAppointments(original);
 const {plan}=projectUnverifiedReferenceDraft(original),draftBefore=structuredClone(plan);
 const day=anchoredDay(plan.days[0]),anchors=structuredClone(day.activities);
 const result=scheduleFlexibleCards([
  candidate('fits',day.date,'12:00','14:00'),
  candidate('too-short',day.date,'09:30','10:20')
 ],[day],{gapMinutes:30});
 assert.deepEqual(result.scheduledIds,['fits']);
 assert.ok(result.withheld.some(w=>w.id==='too-short'));
 assert.deepEqual(day.activities.filter(a=>a.fixed),anchors);
 const added=day.activities.find(a=>a.id==='fits');
 assert.ok(added.start>=720&&added.start+added.duration<=840);
 assert.ok(added.start>=anchors[0].start+anchors[0].duration+30);
 assert.ok(added.start+added.duration+30<=anchors[1].start);
 // An insertion is only a candidate repair. Old transitions do not suddenly
 // become valid edges for the new program; request updated evidence locally.
 const changed=structuredClone(plan);
 changed.days[0].visits.push(visit(added.id,added.start));
 changed.days[0].visits.sort((a,b)=>a.start-b.start);
 const issues=inspectReferenceSchedule(changed);
 assert.ok(issues.some(i=>i.code==='LEG_ADJACENCY_REVIEW'));
 assert.ok(issues.some(i=>i.code==='LEG_MISSING'));
 assert.ok(issues.every(i=>i.dayId===day.id));
 assert.deepEqual(inspectReferenceProtected(changed,owned),[]);
 assert.deepEqual(changed.days.slice(1),draftBefore.days.slice(1));
 assert.deepEqual(plan,draftBefore);
 assert.deepEqual(original,before);
});

test('a missing link or changed protected visit is localized and never repaired by silently moving the plan',()=>{
 const raw=modelPlan(),owned=ownedAppointments(raw);
 const {plan}=projectUnverifiedReferenceDraft(raw),before=structuredClone(plan);
 const broken=structuredClone(plan);
 broken.days[2].legs.splice(1,1);
 const issue=inspectReferenceSchedule(broken);
 assert.deepEqual(issue,[{code:'LEG_MISSING',dayId:'d3',subjectId:'d3-b'}]);
 assert.deepEqual(inspectReferenceProtected(broken,owned),[]);
 const moved=structuredClone(plan);
 moved.days[0].visits[0].start+=5;
 assert.deepEqual(inspectReferenceProtected(moved,owned).map(i=>i.code),['PROTECTED_CONFLICT']);
 assert.deepEqual(plan,before);
 assert.deepEqual(broken.days.filter(d=>d.id!=='d3'),before.days.filter(d=>d.id!=='d3'));
});
