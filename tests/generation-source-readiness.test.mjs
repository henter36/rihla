import test from 'node:test';
import assert from 'node:assert/strict';
import {generationVerificationContext,generationSourceReadiness,sourceReadinessSummary} from '../server/generation-source-readiness.mjs';
import {sourceRegistryTemplate} from '../server/research-source-coverage.mjs';
const date='2027-01-02',url='https://agenda.example.org/event',stamp='2026-12-06T00:00:00Z',digest='a'.repeat(64);
const registry=sourceRegistryTemplate('City');registry.languages=['en'];
Object.assign(registry.categories.find(c=>c.category==='organizers'),{access:'public_review_allowed',basis:'fixture',sources:[{id:'agenda',name:'Agenda',host:'agenda.example.org',pathPrefix:'/event',language:'en',activityTypes:[],basis:'fixture'}]});
const record={id:'a',name:'Market',place:'Square',planningWindows:{[date]:{start:'10:00',end:'12:00'}},fields:[{field:'openingHours',url,sourcePeriodYear:null,retrievedAt:stamp,sha256:digest}]};
const page={url,status:'retrieved',sha256:digest,retrievedAt:stamp,html:'raw body must not be retained',activities:[{activityId:'a',textEvidence:{matches:[{context:'raw excerpt must not be retained'}]}}]};
const state={input:{destination:'City'},hosts:['agenda.example.org'],sourceRegistry:registry,stages:{inspect_primary:{value:{pages:[page]}},inspect_critical:{value:{pages:[{url:'https://agenda.example.org/failed',status:'unavailable'}]}}}};
const trip={days:[{id:'d',date,activities:[{id:'a',title:'Market',place:'Square',start:600,duration:30}]}]};
test('ephemeral context discards raw bodies and failed retrievals, retains exact attribution',()=>{
 const context=generationVerificationContext(state);
 assert.equal(context.inspection.pages.length,1);assert.ok(!JSON.stringify(context).includes('raw'));
 const report=generationSourceReadiness(trip,[record],context);
 assert.equal(report.stops[0].registeredPrimarySourceCount,1);assert.equal(report.ready,0);
 assert.deepEqual(sourceReadinessSummary(report),{total:1,scoped:1,corroborated:0});
});
test('source report uses current allocated stops, never stale research preview or removed activity',()=>{
 const context=generationVerificationContext(state);
 const moved={days:[{...trip.days[0],date:'2027-01-03'}]};
 assert.ok(generationSourceReadiness(moved,[record],context).stops[0].reasons.includes('VISIT_WINDOW_NOT_ESTABLISHED'));
 assert.deepEqual(sourceReadinessSummary(generationSourceReadiness({days:[]},[record],context)),{total:0,scoped:0,corroborated:0});
 assert.equal(generationSourceReadiness(trip,[record],undefined),null);
});
