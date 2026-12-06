import test from 'node:test';
import assert from 'node:assert/strict';
import {criticalFieldDiagnostics,criticalInspectionTargets} from '../server/research-critical-fields.mjs';
const url='https://example.org/venue',hosts=new Set(['example.org']);
const input={destination:'Girona',startDate:'2027-01-01',endDate:'2027-01-03'};
function report({kind='place',name='Forest park',issues=[],pages=[],skipped=[],count=0,preferences,scheduled=false}={}){
 const card={id:'a',kind,name,sources:[{url}]};
 const activity={id:'a',name,place:'Venue',identity:{originalName:'Nom local'},issues,missing:[],directEvidenceCount:count,status:'pending'};
 const saved={input:{...input,activityPreferences:preferences},result:{cards:[card]}};
 const result={activities:[activity],preview:{trip:{days:[{activities:scheduled?[{id:'a'}]:[]}]}}};
 const before=JSON.stringify([saved,result]);
 const r=criticalFieldDiagnostics(saved,{pages,skipped},result,hosts);
 assert.equal(JSON.stringify([saved,result]),before);
 return r;
}
test('nature title is only a hint: public access, access point and restrictions still need evidence',()=>{
 const r=report();const c=r.candidates[0];
 assert.equal(c.kindHint,'natural_place_hint');assert.ok(c.fields.includes('public_access_or_opening_window'));
 assert.ok(c.fields.includes('access_point'));assert.ok(c.fields.includes('current_access_restrictions'));
 assert.ok(!c.fields.includes('party_admission_cost'));assert.equal(c.availabilityConfirmed,false);
 assert.equal(c.target.name,'Nom local');assert.equal(r.verifiedReady,null);assert.equal(r.providerRequests,0);
});
test('events need dates and session windows; explicit cost and age preferences are targeted',()=>{
 const c=report({kind:'event',preferences:{dailyAdmissionBudget:{amount:10,currency:'EUR'},requireAgeEvidence:true}}).candidates[0];
 assert.equal(c.kindHint,'dated_event');assert.ok(c.fields.includes('visit_date'));assert.ok(c.fields.includes('session_or_opening_window'));
 assert.ok(c.fields.includes('party_admission_cost'));assert.ok(c.fields.includes('age_suitability'));
});
test('commercial title takes opening or access path rather than natural access assumption',()=>{
 const c=report({name:'Restaurant Park'}).candidates[0];
 assert.equal(c.kindHint,'commercial_place_hint');assert.ok(c.fields.includes('opening_or_access_window'));assert.ok(!c.fields.includes('public_access_or_opening_window'));
});
test('source discovery, failed retrieval and extraction gaps are distinct',()=>{
 assert.equal(report().candidates[0].reason,'source_discovery_gap');
 assert.equal(report({pages:[{url,status:'unavailable'}]}).candidates[0].reason,'source_fetch_gap');
 assert.equal(report({skipped:[{activityId:'a',reason:'HOST_NOT_APPROVED'}]}).candidates[0].reason,'source_fetch_gap');
 assert.equal(report({pages:[{url,status:'retrieved',activities:[{activityId:'a'}]}]}).candidates[0].reason,'field_extraction_gap');
});
test('reported closures and conflicts outrank missing evidence and never imply a ready visit',()=>{
 const r=report({issues:['STRUCTURED_SESSION_CLOSURE_REVIEW'],scheduled:true});
 assert.equal(r.candidates[0].reason,'reported_closure_requires_review');assert.equal(r.scheduledInDraft,1);assert.equal(r.verifiedReady,null);
 assert.equal(report({issues:['DIRECT_FIELD_CONFLICT']}).candidates[0].reason,'conflicting_evidence');
});

test('targeted pass prioritizes pending candidates, excludes attempted and unrelated hosts, deduplicates shared sources',()=>{
 const other=url+'/other',shared=url+'/shared',mixed=url+'/mixed';
 const saved={result:{cards:[{id:'scheduled',sources:[{url:shared},{url:other}]},{id:'pending',sources:[{url},{url:shared},{url:'https://unknown.example.org/x'}],sourceReview:{observations:[{evidence:'entry\nNotes: mixed',sources:[{url:mixed}]}]}}]}};
 const diagnosis={candidates:[{activityId:'scheduled',planningStatus:'tentative_review_window',scheduledInDraft:true},{activityId:'pending',planningStatus:'pending'}]};
 const targets=criticalInspectionTargets(saved,{pages:[{url,status:'unavailable'}]},diagnosis,hosts);
 assert.deepEqual(targets,[{url:shared,activityIds:['pending','scheduled']},{url:other,activityIds:['scheduled']}]);
});
