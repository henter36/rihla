import test from 'node:test';
import assert from 'node:assert/strict';
import {projectUnverifiedReferenceDraft} from '../server/reference-draft-projection.mjs';

const claim={basis:'source_reported',citations:[{url:'https://fixture.example.org',quote:'unverified fixture quote'}]};
const estimated={basis:'model_estimate',citations:[]};
const place={name:'Fixture museum',address:'Fixture address',identity:claim,location:claim};
const visit=(id,kind,start)=>({id,title:id,kind,place,protectedActivityId:null,start,durationMinutes:60,
 duration:estimated,dateEvidence:claim,hours:claim,openingStart:540,openingEnd:1020,
 price:{amount:20,currency:'EUR'},priceEvidence:claim,availability:'reported_available',
 availabilityEvidence:claim,summary:{text:'Fixture description',fact:claim},note:null});
const leg=(id,fromId,toId,mode)=>({id,fromId,toId,mode,departAt:'2026-12-22T09:00:00+01:00',
 arriveAt:'2026-12-22T09:30:00+01:00',durationMinutes:30,duration:estimated,note:null});
const day={id:'d1',date:'2026-12-22',zone:'Europe/Madrid',city:'Fixture',start:540,end:1080,
 startPlace:place,endPlace:{...place,name:'Next city hotel'},visits:[visit('v2','place',600),visit('v1','place',720)],
 legs:[leg('l1','d1:start','v2','rail'),leg('l2','v2','v1','walk'),leg('l3','v1','d1:end','car')],
 preliminaryOptions:[],freeTimeNote:null};
const result={result:'plan',schemaVersion:1,days:[day],question:null};

test('draft preserves schedule, per-leg modes and overnight anchors without changing raw input',()=>{
 const original=structuredClone(result);
 const {status,plan}=projectUnverifiedReferenceDraft(result);
 assert.equal(status,'reference_draft');
 assert.equal(plan.readiness,'conditional');
 assert.deepEqual(plan.days[0].visits.map(v=>[v.id,v.start,v.durationMinutes]),[['v2',600,60],['v1',720,60]]);
 assert.deepEqual(plan.days[0].legs.map(l=>l.mode),['rail','walk','car']);
 assert.equal(plan.days[0].endPlace.name,'Next city hotel');
 assert.deepEqual(result,original);
});
test('unverified model claims cannot establish source support, hours, price or availability',()=>{
 const {plan}=projectUnverifiedReferenceDraft(result);
 const v=plan.days[0].visits[0];
 assert.deepEqual(plan.sources,[]);
 assert.equal(v.place.identity.verification,'unchecked');
 assert.equal(v.duration.basis,'model_estimate');
 assert.equal(v.duration.verification,'unchecked');
 assert.equal(v.openingStart,null);
 assert.equal(v.openingEnd,null);
 assert.equal(v.price,null);
 assert.equal(v.availability,'unknown');
 assert.equal(v.summary.text,'Fixture description');
 assert.equal(v.summary.fact.verification,'unchecked');
 assert.ok(!JSON.stringify(plan).includes('unverified fixture quote'));
 assert.ok(!JSON.stringify(plan).includes('fixture.example.org'));
});
test('unverified dated event remains visible outside schedule and its legs are not invented',()=>{
 const changed={...result,days:[{...day,visits:[visit('v2','event',600),day.visits[1]]}]};
 const {plan}=projectUnverifiedReferenceDraft(changed),d=plan.days[0];
 assert.deepEqual(d.visits.map(v=>v.id),['v1']);
 assert.equal(d.visits[0].start,720);
 assert.deepEqual(d.preliminaryOptions.map(o=>[o.id,o.proposedStart]),[['v2',600]]);
 assert.deepEqual(d.legs.map(l=>l.id),['l3']);
 assert.deepEqual(plan.issues.map(i=>i.code),['EVENT_DATE_UNVERIFIED','LEG_REVIEW_REQUIRED']);
 assert.ok(plan.issues.every(i=>i.requiresTravelerInput===false));
});
test('question is not a draft and traveler attribution without context is unknown',()=>{
 const question={result:'needs_input',days:[],question:{question:'متى السفر؟',reason:'essential_date_missing'}};
 assert.deepEqual(projectUnverifiedReferenceDraft(question),{status:'needs_input',...question.question});
 const v={...day.visits[0],duration:{basis:'traveler',citations:[]}};
 const {plan}=projectUnverifiedReferenceDraft({...result,days:[{...day,visits:[v]}]});
 assert.equal(plan.days[0].visits[0].duration.basis,'unknown');
});
