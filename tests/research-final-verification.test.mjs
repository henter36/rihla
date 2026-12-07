import test from 'node:test';
import assert from 'node:assert/strict';
import {finalVerificationAudit} from '../server/research-final-verification.mjs';
import {sourceRegistryTemplate} from '../server/research-source-coverage.mjs';
const destination='Girona',url='https://agenda.example.org/event',hosts=new Set(['agenda.example.org']),date='2027-01-02';
const registry=sourceRegistryTemplate(destination);registry.languages=['es'];
Object.assign(registry.categories.find(c=>c.category==='organizers'),{access:'public_review_allowed',basis:'synthetic',sources:[{id:'agenda',name:'Agenda',host:'agenda.example.org',pathPrefix:'/event',language:'es',activityTypes:[],basis:'synthetic'}]});
const field={field:'openingHours',url,sourcePeriodYear:null,retrievedAt:'2026-12-06T00:00:00.000Z',sha256:'a'.repeat(64)};
const record={id:'activity-1',name:'Market',place:'Square',fields:[field],planningWindows:{[date]:{start:'10:00',end:'12:00'}}};
const stop={id:record.id,title:record.name,place:record.place,start:600,duration:30};
const inspection={pages:[{url,status:'retrieved',sha256:field.sha256,retrievedAt:field.retrievedAt,activities:[{activityId:record.id}]}]};
function audit(a=record,s=stop,options={}){
 return finalVerificationAudit({activities:[a],preview:{trip:{days:[{date,activities:[s]}]}}},{destination,registry,hosts,inspection,...options});
}
test('registered retrieved source is scoped evidence, never alone readiness',()=>{
 const r=audit(),s=r.stops[0];assert.equal(s.registeredPrimarySourceCount,1);assert.equal(s.status,'incomplete');assert.equal(r.ready,0);
 assert.ok(s.reasons.includes('ROUTE_NOT_VERIFIED'));assert.ok(s.reasons.includes('ACTIVITY_AUTHORITY_NOT_ESTABLISHED'));assert.ok(!s.reasons.includes('VISIT_WINDOW_NOT_ESTABLISHED'));
});
test('mismatched digest or activity cannot supply evidence',()=>{
 assert.equal(audit(record,stop,{inspection:{pages:[{...inspection.pages[0],sha256:'b'.repeat(64)}]}}).stops[0].directSources.length,0);
 assert.equal(audit(record,stop,{inspection:{pages:[{...inspection.pages[0],activities:[{activityId:'other'}]}]}}).stops[0].registeredPrimarySourceCount,0);
});
test('restricted date and outside window are explicit; traveler appointment remains intact',()=>{
 const r=audit({...record,sourceReview:{excludedDates:[date]}},{...stop,start:720});assert.ok(r.stops[0].reasons.includes('VISIT_DATE_RESTRICTED'));assert.ok(r.stops[0].reasons.includes('VISIT_WINDOW_NOT_ESTABLISHED'));
 const a=audit(record,{...stop,id:'user-fixed-1',fixed:true});assert.equal(a.stops[0].status,'traveler_supplied');assert.equal(a.travelerSupplied,1);
});
test('published point or unregistered source cannot establish authority',()=>{
 const r=audit({...record,identity:{venueObservations:[{point:{latitude:1,longitude:2}}]}},stop,{registry:null});
 assert.equal(r.stops[0].registeredPrimarySourceCount,0);assert.ok(r.stops[0].reasons.includes('NAVIGATION_POINT_NOT_VERIFIED'));
});

test('scoped entrance coordinates are retained with source attribution, not marked verified',()=>{
 const entrance={...field,field:'reportedAccessCoordinates',value:{name:'Gate',latitude:41.98,longitude:2.82}};
 const a={...record,fields:[entrance]},r=audit(a);
 assert.deepEqual(r.stops[0].reportedEntranceCoordinates,[{point:entrance.value,url,retrievedAt:field.retrievedAt}]);
 assert.ok(r.stops[0].reasons.includes('NAVIGATION_POINT_NOT_VERIFIED'));
 assert.equal(audit(a,stop,{registry:null}).stops[0].reportedEntranceCoordinates.length,0);
});

function organizerAudit({name='Agenda',organizerUrl='https://agenda.example.org/',eventOverrides={},pageOverrides={},options={}}={}){
 const event={name:record.name,place:record.place,usableFixedWindow:true,eventStatus:'EventScheduled',localStart:{date,time:'10:00'},localEnd:{date,time:'10:30'},organizers:[{name,url:organizerUrl}],...eventOverrides};
 const page={...inspection.pages[0],activities:[{activityId:record.id,matchedEvents:[event]}],...pageOverrides};
 return audit(record,{...stop,fixed:true},{inspection:{pages:[page]},...options}).stops[0];
}
test('a registered organizer declaration matches the exact scheduled event but does not certify access',()=>{
 const r=organizerAudit();assert.equal(r.organizerClaims.length,1);assert.equal(r.organizerClaims[0].status,'registered_organizer_claim_matched');assert.equal(r.organizerClaims[0].sourceId,'agenda');assert.equal(r.organizerClaims[0].sha256,field.sha256);assert.equal(r.status,'incomplete');assert.ok(r.reasons.includes('ACTIVITY_AUTHORITY_NOT_ESTABLISHED'));
});
test('other organizer, venue, day, time, status, unrelated source and missing registry cannot match',()=>{
 for(const options of [{name:'Other'},{organizerUrl:'https://other.example.org/'},{eventOverrides:{place:'Other'}},{eventOverrides:{localEnd:{date,time:'11:00'}}},{eventOverrides:{eventStatus:'EventCancelled'}},{eventOverrides:{usableFixedWindow:false}},{eventOverrides:{organizers:[{name:'Agenda',url:'https://agenda.example.org/'},{name:'Other',url:'https://other.example.org/'}]}},{pageOverrides:{url:'https://agenda.example.org/other'}},{pageOverrides:{sha256:null}},{options:{registry:null}},{options:{hosts:new Set()}}]){
  assert.deepEqual(organizerAudit(options).organizerClaims,[]);
 }
});

test('matching institutional event corroborates the named organizer only for the same session',()=>{
 const other='https://city.example.net/agenda/market',configured=structuredClone(registry);
 Object.assign(configured.categories.find(c=>c.category==='local_institutions'),{access:'public_review_allowed',basis:'synthetic',sources:[{id:'city',name:'City agenda',host:'city.example.net',pathPrefix:'/agenda',language:'es',activityTypes:[],basis:'synthetic'}]});
 const event={name:record.name,place:record.place,usableFixedWindow:true,eventStatus:'EventScheduled',localStart:{date,time:'10:00'},localEnd:{date,time:'10:30'},organizers:[{name:'Agenda',url:'https://agenda.example.org/'}]};
 const first={...inspection.pages[0],activities:[{activityId:record.id,matchedEvents:[event]}]},second={...first,url:other,sha256:'b'.repeat(64)};
 const run=(p,s={...stop,fixed:true})=>audit(record,s,{registry:configured,hosts:new Set(['agenda.example.org','city.example.net']),inspection:{pages:[first,p]}}).stops[0];
 assert.equal(run(second).corroboratedOrganizers.length,1);assert.equal(run(second).status,'incomplete');
 assert.equal(run({...second,sha256:first.sha256}).corroboratedOrganizers.length,0);
 assert.equal(run({...second,activities:[{activityId:'other',matchedEvents:[event]}]}).corroboratedOrganizers.length,0);
 assert.equal(run({...second,activities:[{activityId:record.id,matchedEvents:[{...event,eventStatus:'EventCancelled'}]}]}).corroboratedOrganizers.length,0);
 assert.equal(run(second,{...stop,fixed:true,title:'Other'}).organizerClaims.length,0);
});

test('fixed sessions require their exact reviewed window, not a flexible or raw session observation',()=>{
 const session={...record,planningWindowBasis:'fixed_session',planningWindows:{[date]:{start:'10:00',end:'10:30'}},status:'tentative_review_window',sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]}};
 const reasons=(a,s)=>audit(a,s).stops[0].reasons;
 assert.ok(!reasons(session,{...stop,fixed:true}).includes('VISIT_WINDOW_NOT_ESTABLISHED'));
 for(const s of [stop,{...stop,fixed:true,duration:15},{...stop,fixed:true,start:610}]){
  assert.ok(reasons(session,s).includes('VISIT_WINDOW_NOT_ESTABLISHED'));
 }
 const rawOnly={...session,planningWindows:{},identity:{sessions:[{date,start:'10:00',end:'10:30',status:'source_session_candidate'}]}};
 assert.ok(reasons(rawOnly,{...stop,fixed:true}).includes('VISIT_WINDOW_NOT_ESTABLISHED'));
});
test('identity mismatch cannot lend source or entrance evidence to the allocated stop',()=>{
 const a={...record,fields:[field,{...field,field:'reportedAccessCoordinates',value:{latitude:1,longitude:2}}]};
 for(const [r,s] of [[a,{...stop,place:'Another branch'}],[{...a,sourceReview:{identityReviewRequired:true}},stop]]){
  const result=audit(r,s).stops[0];
  assert.ok(result.reasons.includes('IDENTITY_REVIEW_REQUIRED'));
  assert.equal(result.registeredPrimarySourceCount,0);
  assert.deepEqual(result.directSources,[]);
  assert.deepEqual(result.reportedEntranceCoordinates,[]);
 }
});
test('review conflicts, pending evidence and unreviewed dates are distinct from closure',()=>{
 const a={...record,status:'pending',sourceReview:{eligibleDates:['2027-01-03'],excludedDates:[],conflicts:[{date,reason:'contradictory hours'}]}};
 const r=audit(a).stops[0];
 for(const reason of ['VISIT_DATE_NOT_REVIEWED','VISIT_EVIDENCE_CONFLICT','VISIT_EVIDENCE_NOT_REVIEWED'])assert.ok(r.reasons.includes(reason));
 assert.equal(r.status,'incomplete');
 assert.ok(!r.reasons.includes('VISIT_DATE_RESTRICTED'));
});
