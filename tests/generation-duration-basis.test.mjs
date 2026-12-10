import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceRegistryTemplate} from '../server/research-source-coverage.mjs';
import {initialActivityDurationBasis} from '../server/generation-duration-basis.mjs';
const day={date:'2026-12-22'};
const stop={id:'activity-1',title:'Museum',place:'Museum A',start:600,duration:60,fixed:false};
const record={id:stop.id,name:stop.title,place:stop.place,status:'tentative_review_window',issues:[],planningVisitMinutes:60,planningVisitEstimate:{basis:'model_visit_estimate',minutes:60,reason:'Self-guided visit'},sourceReview:{conflicts:[]}};
test('duration basis distinguishes an eligible model estimate from a number alone',()=>{
 assert.equal(initialActivityDurationBasis(stop,day,{record}),'model_estimate');
 assert.equal(initialActivityDurationBasis({...stop,start:660},day,{record}),'model_estimate');
 assert.equal(initialActivityDurationBasis({...stop,duration:75},day,{record}),undefined);
 const {planningVisitEstimate,...numberOnly}=record;
 assert.equal(initialActivityDurationBasis(stop,day,{record:numberOnly}),undefined);
 assert.equal(initialActivityDurationBasis(stop,day,{record:{...record,place:'Other'}}),undefined);
 assert.equal(initialActivityDurationBasis(stop,day,{record:{...record,issues:['CONFLICT']}}),undefined);
 assert.equal(initialActivityDurationBasis({...stop,fixed:true},day,{record}),undefined);
});
test('trusted traveler duration is not inferred from an identifier, fixed flag or booking',()=>{
 assert.equal(initialActivityDurationBasis(stop,day,{travelerAppointments:[stop]}),'traveler');
 assert.equal(initialActivityDurationBasis({...stop,id:'user-fixed-1',fixed:true},day),undefined);
 assert.equal(initialActivityDurationBasis({...stop,bookingKey:'booking'},day,{travelerAppointments:[stop],record}),undefined);
 assert.equal(initialActivityDurationBasis(stop,day,{travelerAppointments:[{...stop,duration:75}]}),undefined);
 assert.equal(initialActivityDurationBasis({...stop,fixed:true},day,{record:{...record,planningVisitEstimate:undefined,planningWindowBasis:'fixed_session'}}),undefined);
});

test('published session duration requires matching organizer, venue, date and exact interval',()=>{
 const registry=sourceRegistryTemplate('Madrid');
 registry.languages=['es'];
 const group=registry.categories.find(c=>c.category==='organizers');
 Object.assign(group,{access:'public_review_allowed',basis:'Synthetic operator fixture',sources:[{id:'organizer',name:'Museum A',host:'museum.example',pathPrefix:'/events',language:'es',activityTypes:['event'],basis:'Synthetic source'}]});
 const event={name:stop.title,place:stop.place,usableFixedWindow:true,eventStatus:'EventScheduled',localStart:{date:day.date,time:'10:00'},localEnd:{date:day.date,time:'11:00'},organizers:[{name:'Museum A',url:'https://museum.example/'}]};
 const page={url:'https://museum.example/events/1',status:'retrieved',sha256:'a'.repeat(64),retrievedAt:'2026-12-10T12:00:00Z',activities:[{activityId:stop.id,matchedEvents:[event]}]};
 const verificationContext={registry,destination:'Madrid',hosts:new Set(['museum.example']),inspection:{pages:[page]}};
 const {planningVisitEstimate,...numberOnly}=record;
 const fixedRecord={...numberOnly,planningWindowBasis:'fixed_session'};
 const fixedStop={...stop,fixed:true};
 assert.equal(initialActivityDurationBasis(fixedStop,day,{record:fixedRecord,verificationContext}),'published');
 assert.equal(initialActivityDurationBasis({...fixedStop,duration:75},day,{record:fixedRecord,verificationContext}),undefined);
 assert.equal(initialActivityDurationBasis(fixedStop,{date:'2026-12-23'},{record:fixedRecord,verificationContext}),undefined);
 event.place='Different venue';
 assert.equal(initialActivityDurationBasis(fixedStop,day,{record:fixedRecord,verificationContext}),undefined);
});
