import test from 'node:test';
import assert from 'node:assert/strict';
import {travelerAnswerTaskDefinition,buildTravelerAnswerCandidate} from '../server/reference-traveler-answer-definition.mjs';
import {readTravelerAnswer,validateTravelerAnswer} from '../server/reference-traveler-answer-read.mjs';
import {projectTravelerAnswer} from '../server/reference-traveler-answer-projection.mjs';

const evidence=[{claim:'synthetic price example',basis:'published',url:'https://example.test/price',excerpt:'synthetic',observedAt:'2026-12-25'}];
const price={amount:100,currency:'EUR',unit:'room/night',basis:'estimate',observedAt:'2026-12-25',evidence};
const place=name=>({name,address:null,city:'Madrid',country:'Spain',evidence:[]});
const endpoint=(city,zone)=>({city,country:null,zone});
const option=(carrier,departure,arrival)=>({mode:'flight',carrier,serviceNumber:null,departurePlace:null,arrivalPlace:null,
 departure,arrival,durationMinutes:null,connections:[],price:null,bookingUrl:null,note:null,evidence:[]});
const stayOption=(name,recommended,pricePerNight)=>({name,address:null,area:'centre',room:null,pricePerNight,bookingUrl:null,note:null,evidence:[],recommended});
const entry=(kind,title,start,end,overrides={})=>({kind,title,place:null,from:null,to:null,mode:null,start,end,durationMinutes:null,
 description:null,price:null,bookingUrl:null,note:null,evidence:[],...overrides});
function sample(){
 const origin=endpoint('Riyadh','Asia/Riyadh'),madrid=endpoint('Madrid','Europe/Madrid');
 const hotel=place('Hotel A'),museum=place('Museum'),park=place('Park');
 return {question:null,overview:'Full original answer',period:{startDate:'2027-05-04',endDate:'2027-05-08',reason:null},
  origin,returnCity:origin,stops:[{...madrid,arrivalDate:'2027-05-04',departureDate:'2027-05-08'}],
  outbound:{from:origin,to:madrid,recommended:option('Carrier A','2027-05-04T04:00+03:00','2027-05-04T09:00+02:00'),
   alternatives:[option('Carrier B',null,null)],note:null},
  intercity:[],return:{from:madrid,to:origin,recommended:option('Carrier C','2027-05-08T10:00+02:00','2027-05-08T17:00+03:00'),
   alternatives:[option('Carrier D',null,null)],note:null},
  lodging:[{city:'Madrid',checkIn:'2027-05-04',checkOut:'2027-05-08',options:[stayOption('Hotel A',true,price),stayOption('Hotel B',false,null)],note:null}],
  days:[{date:'2027-05-05',city:'Madrid',zone:'Europe/Madrid',overnightCity:'Madrid',startPlace:hotel,endPlace:park,
   schedule:[entry('transport','Walk','09:30','10:00',{from:hotel,to:museum,mode:'walk'}),
    entry('activity','Fixed museum','10:00','11:00',{place:museum,evidence}),
    entry('rest','Rest','11:00','11:30',{place:museum}),
    entry('transport','To park','11:30','12:00',{from:museum,to:park,mode:null})],
   optionalIdeas:[entry('activity','Unconfirmed event',null,null,{place:park,note:'date not known'})],note:null}],
  unresolved:['Flight fares unknown'],notes:['No confirmed booking']};
}
const context={startDate:'2027-05-04',endDate:'2027-05-08',ownedAppointments:[{id:'private-id',title:'Fixed museum',place:'Museum',date:'2027-05-05',zone:'Europe/Madrid',start:600,durationMinutes:60}]};
const previous={model:'synthetic',store:false,instructions:'old',input:JSON.stringify(context),tools:[{type:'web_search'}],max_tool_calls:40,text:{format:{name:'rihla_reference_general_journey_v4'}}};
const wrap=answer=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]});
test('candidate replaces only model task content, no server appointment ID or dispatch, settings preserved',()=>{
 const before=structuredClone(previous),candidate=buildTravelerAnswerCandidate(previous);
 assert.deepEqual(previous,before);
 assert.equal(candidate.requestBody.model,previous.model);
 assert.deepEqual(candidate.requestBody.tools,previous.tools);
 assert.equal(candidate.requestBody.max_tool_calls,40);
 assert.equal(JSON.parse(candidate.requestBody.input).ownedAppointments[0].id,undefined);
 assert.equal(JSON.parse(candidate.requestBody.input).ownedAppointments[0].title,'Fixed museum');
 assert.equal(candidate.taskIdentity.fingerprint,travelerAnswerTaskDefinition().fingerprint);
 assert.match(candidate.requestFingerprint,/^[0-9a-f]{64}$/);
 assert.ok(!/schemaVersion|dayBindings|pendingTravelDates|return_city/.test(candidate.requestBody.instructions));
 assert.deepEqual(readTravelerAnswer(candidate,wrap(sample())),sample());
 assert.throws(()=>readTravelerAnswer({...candidate,taskIdentity:{...candidate.taskIdentity,fingerprint:'old'}},wrap(sample())),/DEFINITION_MISMATCH/);
 assert.throws(()=>readTravelerAnswer({taskIdentity:null},wrap(sample())),/DEFINITION_MISMATCH/);
});
test('exact original, all travel and lodging choices with unknowns, dates, source and rest preserved independently of view',()=>{
 const answer=sample(),before=JSON.stringify(answer),p=projectTravelerAnswer(answer,context);
 assert.equal(JSON.stringify(answer),before);
 assert.equal(JSON.stringify(p.original),before);
 assert.deepEqual(p.review.conflicts,[]);
 assert.equal(p.view.outbound.fromId,'origin');assert.equal(p.view.outbound.toId,'stop-1');
 assert.equal(p.view.return.toId,'return-city');
 assert.equal(p.view.outbound.alternatives[0].carrier,'Carrier B');assert.equal(p.view.outbound.alternatives[0].departure,null);
 assert.equal(p.view.return.alternatives[0].price,null);
 assert.equal(p.view.lodging[0].selectedOptionId,'stay-1-option-1');
 assert.deepEqual(p.view.lodging[0].options[0].pricePerNight,price);
 assert.equal(p.view.lodging[0].options[1].pricePerNight,null);
 assert.equal(p.view.days[0].lodgingId,'stay-1');
 assert.deepEqual(p.view.days[0].schedule[0].links,{fromId:'day-1:start',toId:'day-1-entry-2'});
 assert.deepEqual(p.view.days[0].schedule[3].links,{fromId:'day-1-entry-3',toId:'day-1:end'});
 assert.equal(p.view.days[0].schedule[2].kind,'rest');
 assert.equal(p.view.days[0].optionalIdeas[0].title,'Unconfirmed event');
 p.view.lodging[0].options[0].pricePerNight.evidence[0].claim='edit';
 assert.equal(JSON.stringify(p.original),before);
 assert.equal(JSON.stringify(answer),before);
});
test('published zero is retained separately from an unknown price in the original, view and estimated subtotal',()=>{
 const answer=sample(),zero={...price,amount:0,unit:'per person',basis:'published'};
 answer.days[0].schedule[1].price=zero;
 answer.days[0].schedule.push(entry('activity','Unpriced visit','12:00','12:30',{place:place('Park')}));
 const original=structuredClone(answer);
 const p=projectTravelerAnswer(answer,{...context,travelers:{adults:2,children:0}});
 const [free,unknown]=[p.view.days[0].schedule[1],p.view.days[0].schedule[4]];
 assert.deepEqual(p.original,original);
 assert.deepEqual(answer,original);
 assert.deepEqual(free.price,zero);
 assert.equal(unknown.price,null);
 assert.deepEqual(p.view.costSummary.totals,[{currency:'EUR',amount:0}]);
 assert.equal(p.view.costSummary.selected.find(row=>row.id===free.id).amount,0);
 assert.ok(!p.view.costSummary.missing.some(row=>row.id===free.id));
 assert.deepEqual(p.view.costSummary.missing.find(row=>row.id===unknown.id),{id:unknown.id,reason:'PRICE_UNKNOWN'});
 assert.equal(p.view.costSummary.complete,false);
});
test('genuine overlap and changed protected appointment are diagnosed, not retimed',()=>{
 const answer=sample();answer.days[0].schedule[1].start='09:50';answer.days[0].schedule[1].end='10:50';
 const p=projectTravelerAnswer(answer,context);
 assert.ok(p.review.conflicts.some(x=>x.code==='ENTRY_OVERLAP'));
 assert.ok(p.review.conflicts.some(x=>x.code==='APPOINTMENT_TIME_CONFLICT'));
 assert.equal(p.original.days[0].schedule[1].start,'09:50');
});
test('unknown or ambiguous day/transport/lodging relationships do not fabricate information',()=>{
 const answer=sample();
 answer.origin=null;answer.outbound=null;answer.lodging.push(structuredClone(answer.lodging[0]));
 answer.days[0].schedule[0].from=null;
 answer.days[0].schedule[1].start=null;
 const p=projectTravelerAnswer(answer,context);
 assert.equal(p.view.origin,null);assert.equal(p.view.outbound,null);
 assert.equal(p.view.days[0].lodgingId,null);
 assert.equal(p.view.days[0].schedule[0].links.fromId,null);
 assert.equal(p.view.days[0].schedule[1].start,null);
 assert.deepEqual(p.review.conflicts,[]);
 assert.ok(p.review.unresolved.some(x=>x.code==='APPOINTMENT_TIMING_UNRESOLVED'));
 assert.deepEqual(p.original,answer);
});
test('international date line: compare only explicit absolute dates, never local dates as chronology',()=>{
 const answer=sample();answer.outbound.recommended.departure='2027-05-04T19:00+09:00';
 answer.outbound.recommended.arrival='2027-05-04T08:00-10:00';
 assert.ok(!projectTravelerAnswer(answer).review.conflicts.some(x=>x.code==='TRAVEL_TIME_CONFLICT'));
 answer.outbound.recommended.arrival='2027-05-03T08:00-10:00';
 assert.ok(projectTravelerAnswer(answer).review.conflicts.some(x=>x.code==='TRAVEL_TIME_CONFLICT'));
});
test('strict shape, refusal, and partial answers: no fabricated plan',()=>{
 const answer=sample();answer.days[0].id='model-id';
 assert.throws(()=>validateTravelerAnswer(answer),/INVALID/);
 const candidate=buildTravelerAnswerCandidate(previous);
 assert.throws(()=>readTravelerAnswer(candidate,{status:'incomplete',output:[]}),/INCOMPLETE/);
 assert.throws(()=>readTravelerAnswer(candidate,{status:'completed',output:[{type:'message',content:[{type:'refusal'}]}]}),/REFUSED/);
 const partial={...sample(),question:'What destination?',overview:null,origin:null,returnCity:null,period:null,stops:[],outbound:null,intercity:[],return:null,lodging:[],days:[]};
 assert.deepEqual(projectTravelerAnswer(readTravelerAnswer(candidate,wrap(partial))).original,partial);
});

test('recover exact write-ahead bytes after reopen, with receipt isolation and no provider',async()=>{
 const {mkdtempSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {randomUUID}=await import('node:crypto');
 const {openGeneralOperatorArchive}=await import('../server/reference-general-operator-archive.mjs');
 const {recoverTravelerAnswer}=await import('../server/reference-traveler-answer-archive.mjs');
 const directory=mkdtempSync(join(tmpdir(),'traveler-answer-'));
 try{
  const candidate=buildTravelerAnswerCandidate(previous);
  const receipt={receiptId:randomUUID(),scope:'single_operator_test_request',binding:{requestFingerprint:candidate.requestFingerprint},issuedAt:1};
  const bytes=Buffer.from(JSON.stringify(wrap(sample()),null,2));
  openGeneralOperatorArchive(directory).write(receipt,bytes,{receivedAt:2});
  const result=recoverTravelerAnswer(directory,receipt,candidate);
  assert.equal(result.status,'projected');assert.deepEqual(result.original,sample());assert.deepEqual(result.review.conflicts,[]);
  assert.deepEqual(openGeneralOperatorArchive(directory).read(receipt).bytes,bytes);
  result.view.days[0].schedule[1].start='12:00';
  assert.deepEqual(recoverTravelerAnswer(directory,receipt,candidate).original,sample());
  assert.throws(()=>recoverTravelerAnswer(directory,{...receipt,binding:{requestFingerprint:'other'}},candidate),/BINDING_MISMATCH/);
  assert.throws(()=>recoverTravelerAnswer(directory,receipt,{...candidate,context:{...context,startDate:'2027-05-03'}}),/BINDING_MISMATCH/);
  assert.deepEqual(recoverTravelerAnswer(directory,{...receipt,receiptId:randomUUID()},candidate),{status:'archive_missing'});
  const invalid={...receipt,receiptId:randomUUID()},badBytes=Buffer.from('not JSON');
  openGeneralOperatorArchive(directory).write(invalid,badBytes,{receivedAt:2});
  assert.equal(recoverTravelerAnswer(directory,invalid,candidate).status,'original_only');
  assert.deepEqual(openGeneralOperatorArchive(directory).read(invalid).bytes,badBytes);
 }finally{rmSync(directory,{recursive:true,force:true})}
});
test('protected appointment offset timestamps use the actual instant and local date; alternative times do not conflict',()=>{
 const answer=sample(),fixed=answer.days[0].schedule[1];
 fixed.start='2027-05-05T08:00Z';fixed.end='2027-05-05T09:00Z';
 assert.ok(!projectTravelerAnswer(answer,context).review.conflicts.some(x=>x.code==='APPOINTMENT_TIME_CONFLICT'));
 fixed.start='2027-05-05T09:00Z';fixed.end='2027-05-05T10:00Z';
 assert.ok(projectTravelerAnswer(answer,context).review.conflicts.some(x=>x.code==='APPOINTMENT_TIME_CONFLICT'));
});

test('mixed local and offset times share an instant basis without retiming; inconsistent duration is visible',()=>{
 const answer=sample(),fixed=answer.days[0].schedule[1],rest=answer.days[0].schedule[2];
 fixed.start='2027-05-05T08:00Z';fixed.end='2027-05-05T09:00Z';fixed.durationMinutes=600;
 rest.start='10:45';
 const p=projectTravelerAnswer(answer,context);
 assert.ok(p.review.conflicts.some(f=>f.code==='ENTRY_OVERLAP'&&f.id==='day-1-entry-3'));
 assert.ok(p.review.unresolved.some(f=>f.code==='ENTRY_DURATION_UNRESOLVED'&&f.id==='day-1-entry-2'));
 assert.deepEqual(p.original,answer);
 rest.start='11:00';fixed.durationMinutes=60;
 const corrected=projectTravelerAnswer(answer,context);
 assert.deepEqual(corrected.review.conflicts,[]);
 assert.ok(!corrected.review.unresolved.some(f=>f.code==='ENTRY_DURATION_UNRESOLVED'));
});
test('protected appointment conflicts with selected travel, not alternatives or exact boundary',()=>{
 const answer=sample(),flight=answer.return.recommended;
 flight.departure='2027-05-05T10:15+02:00';flight.arrival='2027-05-05T17:00+03:00';
 assert.ok(projectTravelerAnswer(answer,context).review.conflicts.some(f=>f.code==='APPOINTMENT_TRAVEL_CONFLICT'&&f.id==='private-id'));
 flight.arrival=null;
 assert.ok(projectTravelerAnswer(answer,context).review.conflicts.some(f=>f.code==='APPOINTMENT_TRAVEL_CONFLICT'));
 flight.departure='2027-05-05T11:00+02:00';
 answer.return.alternatives[0].departure='2027-05-05T10:15+02:00';
 assert.ok(!projectTravelerAnswer(answer,context).review.conflicts.some(f=>f.code==='APPOINTMENT_TRAVEL_CONFLICT'));
});
test('duplicate, missing and post-departure itinerary dates stay original with explicit diagnostics',()=>{
 const answer=sample(),day=answer.days[0];
 answer.days.push(structuredClone(day),{...structuredClone(day),date:'2027-05-09'});
 const p=projectTravelerAnswer(answer,context);
 assert.ok(p.review.unresolved.some(f=>f.code==='DAY_DATE_DUPLICATE'));
 assert.ok(p.review.unresolved.some(f=>f.code==='DAY_COVERAGE_UNRESOLVED'&&f.id==='2027-05-06/2027-05-07'));
 assert.ok(p.review.unresolved.some(f=>f.code==='DAY_AFTER_DEPARTURE'&&f.id==='day-3'));
 assert.deepEqual(p.original,answer);
 assert.equal(p.view.days.length,3);
});
test('flexible period does not silently ignore requested duration or propose a past start',()=>{
 const answer=sample();answer.period={startDate:'2027-05-01',endDate:'2027-05-30',reason:null};
 const p=projectTravelerAnswer(answer,{durationDays:5,requestReferenceDate:'2027-05-02'});
 assert.ok(p.review.unresolved.some(f=>f.code==='PERIOD_DURATION_UNRESOLVED'));
 assert.ok(p.review.unresolved.some(f=>f.code==='PERIOD_BEFORE_REQUEST'));
 assert.deepEqual(p.original.period,answer.period);
});

test('cost comparison is dated, selected, currency-separated and never assumes a room count',()=>{
 const answer=sample(),unitPrice=(amount,currency,unit,observedAt='2026-12-25')=>({...price,amount,currency,unit,observedAt});
 answer.outbound.recommended.price=unitPrice(120,'EUR','per person');
 answer.outbound.alternatives[0].price=unitPrice(90,'EUR','per person');
 answer.return.recommended.price=unitPrice(400,'SAR','total per direction');
 answer.days[0].schedule[1].price=unitPrice(20,'EUR','per adult');
 answer.days[0].schedule[3].price=unitPrice(4,'EUR','per person');
 const travelers={adults:2,children:0};
 const p=projectTravelerAnswer(answer,{...context,travelers});
 const cost=p.view.costSummary;
 assert.deepEqual(cost.totals,[{currency:'EUR',amount:280},{currency:'SAR',amount:400}]);
 assert.equal(cost.complete,false);
 assert.equal(cost.options.find(o=>o.id==='outbound-alternative-1').amount,180);
 const hotel=cost.options.find(o=>o.id==='stay-1-option-1');
 assert.equal(hotel.amount,400);assert.equal(hotel.basis,'one_room_reference');
 assert.ok(cost.missing.some(o=>o.id===hotel.id&&o.reason==='ROOM_COUNT_UNKNOWN'));
 assert.ok(cost.missing.some(o=>o.reason==='TRANSPORT_NOT_TOTALLED'));
 assert.deepEqual(projectTravelerAnswer(answer,{...context,travelers},{outbound:'outbound-alternative-1'}).view.costSummary.totals,
  [{currency:'EUR',amount:220},{currency:'SAR',amount:400}]);
 answer.outbound.recommended.price.observedAt=null;
 assert.ok(projectTravelerAnswer(answer,{...context,travelers}).view.costSummary.missing.some(o=>o.id==='outbound-recommended'&&o.reason==='PRICE_UNKNOWN'));
 const family=projectTravelerAnswer(answer,{...context,travelers:{adults:2,children:1}}).view.costSummary;
 assert.ok(family.missing.some(o=>o.id==='day-1-entry-2'&&o.reason==='CHILD_PRICE_UNKNOWN'));
});

test('selected travel respects an explicit arrival window without mistaking offset dates for instants',()=>{
 const answer=sample();
 answer.outbound.alternatives[0]=option('Later carrier','2027-05-04T05:00+03:00','2027-05-04T12:00+02:00');
 const ctx={...context,travelerScenario:{arrival:{earliest:'2027-05-04T08:00+02:00',latest:'2027-05-04T10:00+02:00'}}};
 const selection={outbound:'outbound-alternative-1'};
 const result=projectTravelerAnswer(answer,ctx,selection);
 assert.ok(result.review.conflicts.some(o=>o.code==='SELECTED_TRAVEL_WINDOW_REVIEW'));
 assert.equal(result.view.outbound.recommended.departure,answer.outbound.recommended.departure);
 answer.outbound.alternatives[0].arrival='2027-05-04T08:30Z';
 assert.ok(projectTravelerAnswer(answer,ctx,selection).review.conflicts.some(o=>o.code==='SELECTED_TRAVEL_WINDOW_REVIEW'));
 answer.outbound.alternatives[0].arrival='2027-05-04T08:00Z';
 assert.ok(!projectTravelerAnswer(answer,ctx,selection).review.conflicts.some(o=>o.code==='SELECTED_TRAVEL_WINDOW_REVIEW'));
});

test('initial travel recommendation outside the traveler windows stays reviewable; an explicit incompatible choice conflicts',()=>{
 const answer=sample();
 const ctx={...context,travelerScenario:{
  arrival:{earliest:'2027-05-04T08:00+02:00',latest:'2027-05-04T10:00+02:00'},
  departure:{earliest:'2027-05-08T10:00+02:00',latest:'2027-05-08T13:00+02:00'}}};
 answer.outbound.recommended.arrival='2027-05-04T08:01Z';
 answer.return.recommended.departure='2027-05-08T07:59Z';
 const before=structuredClone(answer),result=projectTravelerAnswer(answer,ctx);
 assert.deepEqual(result.review.unresolved.filter(o=>o.code==='SELECTED_TRAVEL_WINDOW_REVIEW').map(o=>o.id),['outbound','return']);
 assert.ok(!result.review.conflicts.some(o=>o.code==='SELECTED_TRAVEL_WINDOW_REVIEW'));
 const explicit=projectTravelerAnswer(answer,ctx,{outbound:'outbound-recommended',return:'return-recommended'});
 assert.deepEqual(explicit.review.conflicts.filter(o=>o.code==='SELECTED_TRAVEL_WINDOW_REVIEW').map(o=>o.id),['outbound','return']);
 assert.deepEqual(result.original,before);
 assert.deepEqual(answer,before);
 // Exact boundary instants pass even with a different written offset.
 answer.outbound.recommended.arrival='2027-05-04T08:00Z';
 answer.return.recommended.departure='2027-05-08T08:00Z';
 // An unsuitable, unselected alternative is not a simultaneous itinerary.
 answer.outbound.alternatives[0].arrival='2027-05-04T12:00+02:00';
 const valid=projectTravelerAnswer(answer,ctx);
 assert.ok(!valid.review.conflicts.some(o=>o.code==='SELECTED_TRAVEL_WINDOW_REVIEW'));
 assert.ok(!valid.review.unresolved.some(o=>o.code==='SELECTED_TRAVEL_WINDOW_REVIEW'));
 assert.ok(!valid.review.unresolved.some(o=>o.code==='SELECTED_TRAVEL_CONNECTION_REVIEW'));
 answer.outbound.recommended.arrival=null;
 const unknown=projectTravelerAnswer(answer,ctx);
 assert.ok(unknown.review.unresolved.some(o=>o.code==='SELECTED_TRAVEL_WINDOW_REVIEW'&&o.id==='outbound'));
 assert.ok(!unknown.review.conflicts.some(o=>o.code==='SELECTED_TRAVEL_WINDOW_REVIEW'));
 assert.equal(unknown.original.outbound.recommended.arrival,null);
});

test('initial return recommendation respects known local arrival date without changing the trip end',()=>{
 const answer=sample();
 const ctx={...context,travelerScenario:{returnArrivalDate:'2027-05-09',returnArrivalZone:'Asia/Riyadh'}};
 const wrong=projectTravelerAnswer(answer,ctx);
 assert.ok(wrong.review.unresolved.some(o=>o.code==='SELECTED_TRAVEL_RETURN_DATE_REVIEW'&&o.id==='return'));
 assert.ok(!wrong.review.conflicts.some(o=>o.code==='SELECTED_TRAVEL_RETURN_DATE_REVIEW'));
 assert.ok(projectTravelerAnswer(answer,ctx,{return:'return-recommended'}).review.conflicts.some(o=>o.code==='SELECTED_TRAVEL_RETURN_DATE_REVIEW'));
 answer.return.recommended.arrival='2027-05-08T22:00Z';
 const valid=projectTravelerAnswer(answer,ctx);
 assert.ok(!valid.review.conflicts.some(o=>o.code==='SELECTED_TRAVEL_RETURN_DATE_REVIEW'));
 assert.ok(!valid.review.unresolved.some(o=>o.code==='SELECTED_TRAVEL_RETURN_DATE_REVIEW'));
 assert.equal(valid.original.period.endDate,'2027-05-08');
 assert.equal(valid.original.return.recommended.arrival,'2027-05-08T22:00Z');
 answer.return.recommended.arrival=null;
 const unknown=projectTravelerAnswer(answer,ctx);
 assert.ok(unknown.review.unresolved.some(o=>o.code==='SELECTED_TRAVEL_RETURN_DATE_REVIEW'&&o.id==='return'));
 assert.ok(!unknown.review.conflicts.some(o=>o.code==='SELECTED_TRAVEL_RETURN_DATE_REVIEW'));
 assert.equal(unknown.view.return.selectedOption.arrival,null);
});

test('explicitly returning to the original recommendation still reviews current itinerary timing',()=>{
 const answer=sample();
 answer.return.recommended.departure='2027-05-05T09:45+02:00';
 answer.return.recommended.arrival='2027-05-05T16:00+03:00';
 const p=projectTravelerAnswer(answer,context,{return:'return-recommended'});
 assert.ok(p.review.conflicts.some(o=>o.code==='SELECTED_TRAVEL_ACTIVITY_CONFLICT'&&o.id==='day-1-entry-2'));
 assert.equal(p.view.return.selectedOption.id,'return-recommended');
 assert.deepEqual(p.original,answer);
});

// Structural edits use stable slot IDs and retain the model's alternative
// timing and provenance, including unknowns, rather than inventing a schedule.
import {deriveTravelerAnswerEdit} from '../server/reference-traveler-trip-edit.mjs';
function editableAnswer(){
 const answer=sample(),day=answer.days[0];
 day.schedule.push(entry('activity','Flexible park','14:00','15:00',{place:place('Park'),durationMinutes:60}));
 day.optionalIdeas.push(entry('activity','Different gallery','14:00','15:00',{place:place('Gallery'),durationMinutes:60,evidence}));
 return answer;
}
test('structural replacement keeps model evidence, unknown time and stable original slot; removal restores the unused idea',()=>{
 const answer=editableAnswer(),before=JSON.stringify(answer),p=projectTravelerAnswer(answer,context);
 const chosen=deriveTravelerAnswerEdit(p,context,{kind:'replace_activity',activityId:'day-1-entry-5',optionId:'day-1-idea-1'});
 assert.equal(chosen.replacementEntry.start,null);
 assert.equal(chosen.replacementEntry.end,null);
 assert.equal(chosen.replacementEntry.replacementOptionId,'day-1-idea-1');
 assert.equal(chosen.changed.view.days[0].optionalIdeas.some(x=>x.id==='day-1-idea-1'),false);
 assert.ok(chosen.changed.review.unresolved.some(f=>f.code==='ACTIVITY_REPLACEMENT_TIME_REVIEW'));
 assert.deepEqual(chosen.changed.view.days[0].schedule.slice(0,4),p.view.days[0].schedule.slice(0,4));
 const removed=deriveTravelerAnswerEdit(chosen.changed,context,{kind:'remove_activity',activityId:'day-1-entry-5'});
 assert.equal(removed.replacementEntry,null);
 assert.ok(removed.changed.view.days[0].optionalIdeas.some(x=>x.id==='day-1-idea-1'));
 assert.equal(JSON.stringify(removed.changed.original),before);
 assert.equal(JSON.stringify(answer),before);
});
test('structural edits reject fixed appointment, wrong day, real overlap, and known time during an unscheduled owned appointment',()=>{
 const answer=editableAnswer(),day=answer.days[0];
 day.optionalIdeas.push(entry('activity','Overlap','10:30',null,{place:place('Gallery')}));
 day.optionalIdeas.push(entry('activity','Wrong date','2027-05-06T14:00+02:00','2027-05-06T15:00+02:00',{place:place('Gallery')}));
 day.optionalIdeas.push(entry('activity','Partial during owned event','16:30',null,{place:place('Gallery')}));
 const ctx={...context,ownedAppointments:[...context.ownedAppointments,{id:'later',title:'Owned later',place:'Different',date:day.date,zone:day.zone,start:960,durationMinutes:60}]};
 const p=projectTravelerAnswer(answer,ctx),edit={kind:'replace_activity',activityId:'day-1-entry-5'};
 assert.throws(()=>deriveTravelerAnswerEdit(p,ctx,{kind:'remove_activity',activityId:'day-1-entry-2'}),/REFERENCE_EDIT_PROTECTED/);
 assert.throws(()=>deriveTravelerAnswerEdit(p,ctx,{...edit,optionId:'day-2-idea-1'}),/REFERENCE_EDIT_INVALID/);
 for(const optionId of ['day-1-idea-3','day-1-idea-4','day-1-idea-5']){
  assert.throws(()=>deriveTravelerAnswerEdit(p,ctx,{...edit,optionId}),/REFERENCE_EDIT_WINDOW_CONFLICT/);
 }
 const changed=deriveTravelerAnswerEdit(p,ctx,{...edit,optionId:'day-1-idea-2'});
 assert.deepEqual(changed.replacementEntry.evidence,evidence);
 assert.equal(changed.replacementEntry.start,'14:00');
 assert.equal(changed.replacementEntry.end,'15:00');
});

test('structural edit preserves protected identity with an unknown day and rejects replacement beyond a known return departure',()=>{
 const answer=editableAnswer(),day=answer.days[0];
 day.date=null;
 const unknown=projectTravelerAnswer(answer,context);
 assert.throws(()=>deriveTravelerAnswerEdit(unknown,context,{kind:'remove_activity',activityId:'day-1-entry-2'}),/REFERENCE_EDIT_PROTECTED/);
 day.date='2027-05-08';
 answer.days[0].optionalIdeas[1].start='17:00';
 answer.days[0].optionalIdeas[1].end='18:00';
 const p=projectTravelerAnswer(answer,context);
 assert.throws(()=>deriveTravelerAnswerEdit(p,context,{kind:'replace_activity',activityId:'day-1-entry-5',optionId:'day-1-idea-2'}),/REFERENCE_EDIT_WINDOW_CONFLICT/);
});

test('ambiguous multi-segment totals remain dated references rather than being double-counted',()=>{
 const answer=sample(),fare={...price,amount:200,unit:'total'};
 answer.outbound.recommended.price=fare;
 answer.return.recommended.price={...fare,unit:'per booking'};
 const p=projectTravelerAnswer(answer,{...context,travelers:{adults:2,children:0}});
 assert.deepEqual(p.view.costSummary.totals,[]);
 assert.deepEqual(p.view.costSummary.selected.filter(o=>o.reason==='TRAVEL_PRICE_SCOPE_UNKNOWN').map(o=>[o.id,o.amount,o.basis]),
  [['outbound-recommended',200,'travel_scope_reference'],['return-recommended',200,'travel_scope_reference']]);
 answer.return.recommended.price.unit='total per direction';
 const explicit=projectTravelerAnswer(answer,context);
 assert.deepEqual(explicit.view.costSummary.totals,[{currency:'EUR',amount:200}]);
 assert.equal(explicit.original.outbound.recommended.price.amount,200);
});
test('meal during an explicitly chosen flight receives an entry warning without inventing a conflict',()=>{
 const answer=sample(),day=answer.days[0];
 day.date='2027-05-08';
 day.schedule=[entry('meal','Breakfast','08:00','08:30'),entry('rest','Rest','09:00','09:30')];
 answer.return.alternatives[0]=option('Early carrier','2027-05-08T07:50+02:00','2027-05-08T10:00+03:00');
 const p=projectTravelerAnswer(answer,{...context,ownedAppointments:[]},{return:'return-alternative-1'});
 assert.ok(p.review.unresolved.some(f=>f.code==='SELECTED_TRAVEL_ENTRY_REVIEW'&&f.id==='day-1-entry-1'));
 assert.ok(p.review.unresolved.some(f=>f.code==='SELECTED_TRAVEL_ENTRY_REVIEW'&&f.id==='day-1-entry-2'));
 assert.deepEqual(p.review.conflicts,[]);
 assert.deepEqual(p.original.days[0].schedule,day.schedule);
});
