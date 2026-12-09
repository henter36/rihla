import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {draftOriginalPlaces,attachDraftOriginalPlaces} from '../server/generation-original-places.mjs';
import {prepareStopPlaces} from '../server/stop-place-preparation.mjs';
import {assertSchema} from './contract-response-check.mjs';
const url='https://example.org/event',point={latitude:40,longitude:2};
const address={street:'1 Main St',postalCode:'12345',city:'Madrid',region:null,country:'Spain'};
const observation={name:'City Museum',address,point:null,pointKind:null,sources:[{url}]};
const record={id:'a',name:'Museum visit',place:'City Museum',identity:{activityId:'a',venueName:'City Museum',locationStatus:'location_matching_required',issues:[],venueObservations:[observation]}};
const preview={model:{days:[{id:'d',items:[{kind:'activity',id:'s',activityId:'a',title:record.name,place:record.place}]}]}};
const project=(observations,extra={})=>draftOriginalPlaces(preview,[{...record,identity:{...record.identity,venueObservations:observations,...extra}}]);
test('address-only evidence is projected from the exact published observation and can resolve a station',async()=>{
 const [prepared]=project([observation]);
 assertSchema('PreparedStationPlace',prepared);
 assert.deepEqual(prepared.originalPlace.address,{streetAddress:'1 Main St',postalCode:'12345',city:'Madrid',region:null,country:'Spain'});
 assert.equal(prepared.originalPlace.point,null);
 assert.equal(prepared.originalPlace.sourceRef,url);
 assert.equal(prepared.originalPlace.retention,'request_only');
 const template={days:[{dayId:'d',stops:[{id:'s',label:'City Museum'}]}]};
 assert.deepEqual(attachDraftOriginalPlaces(template,[prepared]).days[0].stops[0].originalPlace,prepared.originalPlace);
 const calls=[];
 const result=await prepareStopPlaces({stations:[{dayId:'d',stopId:'s',label:'City Museum'}],evidence:[{...prepared,evidence:prepared.originalPlace}],destination:'Spain'},{search:async({query})=>{calls.push(query);return {status:'place_candidates',complete:true,places:[{placeId:'museum',name:'City Museum',address:'1 Main St, 12345 Madrid, Spain',point}]}}});
 assert.deepEqual(calls,['City Museum 1 Main St 12345 Madrid Spain']);
 assert.equal(result.stations[0].proposedPlace.match,'matched');
 assert.equal(result.stations[0].proposedPlace.placeId,'museum');
});
test('point-only evidence remains useful and partial addresses are not fabricated',()=>{
 const located={...observation,point,pointKind:'published_location_not_verified_entrance',address:null};
 const partial={...observation,address:{city:'Madrid'}};
 const [p]=project([located,partial],{locationStatus:'published_point_review_required'});
 assert.deepEqual(p.originalPlace.point,point);
 assert.equal(p.originalPlace.address,null);
 assert.equal(project([partial])[0].originalPlace.address.streetAddress,null);
 assert.equal(project([partial])[0].originalPlace.address.city,'Madrid');
});
test('conflicting addresses, unrelated identities and invalid source references cannot supply an original place',()=>{
 assert.deepEqual(project([observation,{...observation,address:{...address,street:'2 Main St'}}]),[]);
 assert.deepEqual(project([{...observation,name:'Other museum'}]),[]);
 assert.deepEqual(project([{...observation,sources:[{url:'https://example.org/event?token=secret'}]}]),[]);
 assert.deepEqual(project([observation],{activityId:'other'}),[]);
 assert.deepEqual(project([observation],{locationStatus:'ambiguous'}),[]);
 assert.deepEqual(project([observation],{issues:['VENUE_POINT_CONFLICT']}),[]);
});
test('published point and address from the same observation stay together',()=>{
 const [p]=project([{...observation,point,pointKind:'published_location_not_verified_entrance'}],{locationStatus:'published_point_review_required'});
 assert.deepEqual(p.originalPlace.point,point);
 assert.equal(p.originalPlace.address.streetAddress,'1 Main St');
 assert.equal(p.originalPlace.reviewRequired,true);
});

test('an ineligible point URL cannot suppress a separately published valid address',()=>{
 const located={...observation,address:null,point,pointKind:'published_location_not_verified_entrance',sources:[{url:'https://example.org/map?token=private'}]};
 const [p]=project([located,observation],{locationStatus:'published_point_review_required'});
 assert.equal(p.originalPlace.sourceRef,url);
 assert.equal(p.originalPlace.point,null);
 assert.equal(p.originalPlace.address.streetAddress,'1 Main St');
 assert.deepEqual(project([located]),[]);
});
test('a restored point-only observation cannot reconstruct an omitted address',()=>{
 const reduced={name:observation.name,point:null,pointKind:null,sources:observation.sources};
 assert.deepEqual(project([reduced]),[]);
 const [p]=project([{...reduced,point,pointKind:'published_location_not_verified_entrance'}],{locationStatus:'published_point_review_required'});
 assert.equal(p.originalPlace.address,null);
 assert.deepEqual(p.originalPlace.point,point);
});

test('later registered URL of the same observation supplies its source language',async()=>{
 const registered='https://local.example.org/ca/museum';
 const registry={languages:['es','ca'],categories:[{access:'public_review_allowed',sources:[{host:'local.example.org',pathPrefix:'/ca',language:'ca'}]}]};
 const observed={...observation,sources:[{url},{url:registered}]};
 const [prepared]=draftOriginalPlaces(preview,[{...record,identity:{...record.identity,venueObservations:[observed]}}],registry);
 assert.equal(prepared.originalPlace.sourceRef,registered);
 const result=await prepareStopPlaces({stations:[{dayId:'d',stopId:'s',label:'City Museum'}],evidence:[{...prepared,evidence:prepared.originalPlace}],destination:'Spain'},{registry,search:async(_input,opts)=>{
  assert.equal(opts.languageCode,'ca');
  return {status:'place_candidates',complete:true,places:[{placeId:'museum',name:'City Museum',address:'1 Main St, 12345 Madrid, Spain',point}]};
 }});
 assert.equal(result.stations[0].proposedPlace.placeId,'museum');
 assert.equal(result.stations[0].proposedPlace.match,'matched');
});

test('optional place outcomes pass both response schemas and follow exact station identity',()=>{
 const example=JSON.parse(readFileSync(new URL('../contracts/examples/current/prepared-place-outcomes.json',import.meta.url),'utf8'));
 const {preparedPlaces,routeReviewTemplate}=example;
 for(const row of preparedPlaces){assertSchema('PreparedStationPlace',row)}
 assertSchema('RouteReviewTemplate',routeReviewTemplate);
 const bare=structuredClone(routeReviewTemplate);
 for(const stop of bare.days[0].stops){delete stop.searchOutcome;delete stop.proposedPlace;delete stop.alternatives;delete stop.originalPlace}
 const attached=attachDraftOriginalPlaces(bare,preparedPlaces);
 assert.deepEqual(attached.days[0].stops.map(s=>s.searchOutcome),preparedPlaces.map(s=>s.searchOutcome));
 assert.equal(attached.days[0].stops.at(-1).searchOutcome,undefined);
 assert.throws(()=>assertSchema('PreparedStationPlace',{...preparedPlaces[0],searchOutcome:'untrusted'}));
 const invalid=structuredClone(routeReviewTemplate);invalid.days[0].stops[0].searchOutcome='untrusted';
 assert.throws(()=>assertSchema('RouteReviewTemplate',invalid));
 const changed=structuredClone(bare);changed.days[0].stops[1].label='Different label';
 assert.equal(attachDraftOriginalPlaces(changed,preparedPlaces).days[0].stops[1].searchOutcome,undefined);
});
