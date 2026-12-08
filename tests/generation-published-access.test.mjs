import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceRegistryTemplate} from '../server/research-source-coverage.mjs';
import {publishedAccessPoints} from '../server/generation-published-access.mjs';
import {prepareGeneratedPlaces,preparedRouteSelection} from '../server/generation-prepared-places.mjs';
const destination='Synthetic City',url='https://park.example.org/visit',date='2027-01-02',point={latitude:40,longitude:2},sha256='a'.repeat(64),retrievedAt='2026-12-08T00:00:00Z';
const registry=sourceRegistryTemplate(destination);
registry.languages=['en'];
Object.assign(registry.categories.find(c=>c.category==='organizers'),{access:'public_review_allowed',basis:'Synthetic only',sources:[{id:'park',name:'Park operator',host:'park.example.org',pathPrefix:'/',language:'en',activityTypes:[],basis:'Synthetic permission'}]});
const context={destination,registry,inspection:{pages:[{url,sha256,retrievedAt,status:'retrieved',activities:[{activityId:'a'}]}]}};
const field=(field,value)=>({field,value,url,sha256,retrievedAt,sourcePeriodYear:null});
const record={id:'a',name:'Park visit',place:'Park',status:'tentative_review_window',issues:[],sourceReview:{excludedDates:[],conflicts:[]},fields:[field('placeAccess','public_access_reported'),field('reportedAccessCoordinates',{name:'North gate',...point})]};
const preview={trip:{destination},model:{days:[{id:'d',date,startPlace:'Hotel',endPlace:'Hotel',items:[{id:'item-a',activityId:'a',kind:'activity',title:'Park visit',place:'Park'}]}]}};
test('registered inspected named entrance without street address is reused and never searched',async()=>{
 const rows=publishedAccessPoints(preview,[record],context);
 assert.deepEqual(rows,[{dayId:'d',stopId:'item-a',label:'Park',point}]);
 const calls=[];
 await prepareGeneratedPlaces(preview,[],{accessPoints:rows,search:async({query})=>{calls.push(query);return {status:'place_candidates',places:[]}}});
 assert.deepEqual(calls,['Hotel Synthetic City']);
 const result=preparedRouteSelection({tripId:'t',baseRevision:1,fingerprint:'f',days:[{dayId:'d',date,zone:'Europe/Madrid',legs:[],stops:[{id:'item-a',label:'Park'}]}]},rows);
 assert.deepEqual(result.selection.days[0].stops,[{id:'item-a',label:'Park',point,confirmed:true}]);
});
test('centroid, conflicting gate, missing provenance, closure and wrong station cannot serve automatic routing',()=>{
 for(const c of [
  {...record,identity:{venueObservations:[{name:'Park',point,pointKind:'published_location_not_verified_entrance',sources:[{url}]}]},fields:[field('placeAccess','public_access_reported')]},
  {...record,fields:[...record.fields,field('reportedAccessCoordinates',{name:'South gate',...point})]},
  {...record,fields:[...record.fields,field('reportedClosureRange',{from:date,to:date})]},
  {...record,fields:[...record.fields,field('placeAccess','restricted_access_reported')]},
  {...record,fields:[record.fields[0],field('reportedAccessCoordinates',{name:'Park',...point})]},
  {...record,fields:[record.fields[0],{...record.fields[1],sha256:'b'.repeat(64)}]},
  {...record,place:'Other branch'}
 ])assert.deepEqual(publishedAccessPoints(preview,[c],context),[]);
 assert.deepEqual(publishedAccessPoints(preview,[record],{...context,registry:null}),[]);
 assert.deepEqual(publishedAccessPoints(preview,[record],{...context,inspection:{pages:[]}}),[]);
});
