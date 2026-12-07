import test from 'node:test';
import assert from 'node:assert/strict';
import {generationSourceRegistry,generationSourceSummary} from '../server/generation-source-registry.mjs';
import {sourceRegistryTemplate,discoverySourceHints} from '../server/research-source-coverage.mjs';
const file='/operator/registry.json',env={RIHLA_GENERATION_SOURCE_REGISTRY_FILE:file};
const registry=sourceRegistryTemplate('Girona');
registry.languages=['ca'];
Object.assign(registry.categories.find(c=>c.category==='organizers'),{access:'public_review_allowed',basis:'synthetic fixture',sources:[{id:'agenda',name:'Agenda',host:'example.org',pathPrefix:'/events',language:'ca',activityTypes:[],basis:'fixture'}]});
test('configured registry uses the existing source schema and exact destination, no traveler path',()=>{
 const read=(p,encoding)=>{assert.equal(p,file);assert.equal(encoding,'utf8');return JSON.stringify(registry)};
 const r=generationSourceRegistry(' GIRONA ',env,read);
 assert.equal(r.status,'configured');assert.equal(discoverySourceHints(r.registry,'Girona').sourceTargets[0].sources[0].host,'example.org');
 const other=generationSourceRegistry('Other',env,read);assert.equal(other.status,'destination_not_configured');assert.deepEqual(discoverySourceHints(other.registry,'Other').sourceTargets,[]);
});
test('unconfigured, unreadable, relative and invalid registry do not suppress broad discovery',()=>{
 const denied=()=>{throw Error('private path')};
 assert.equal(generationSourceRegistry('Girona',{},denied).status,'not_configured');
 assert.equal(generationSourceRegistry('Girona',env,denied).status,'configuration_invalid');
 let reads=0;assert.equal(generationSourceRegistry('Girona',{RIHLA_GENERATION_SOURCE_REGISTRY_FILE:'relative'},()=>{reads++}).status,'configuration_invalid');assert.equal(reads,0);
 const wrong={...registry,languages:[]};const r=generationSourceRegistry('Girona',env,()=>JSON.stringify(wrong));assert.equal(r.status,'configuration_invalid');assert.deepEqual(discoverySourceHints(r.registry,'Girona').sourceTargets,[]);
});
test('source coverage counts distinguish unavailable configuration from zero counts',()=>{
 assert.deepEqual(generationSourceSummary('configured',{categories:[{registeredSources:3,consultedSources:1}]}),{status:'configured',registered:3,consulted:1});
 assert.deepEqual(generationSourceSummary('configuration_invalid'),{status:'configuration_invalid',registered:null,consulted:null});
 assert.equal(generationSourceSummary(undefined),null);
});
