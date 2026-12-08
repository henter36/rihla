import test from 'node:test';
import assert from 'node:assert/strict';
import {preparedRouteSelection,currentPreparedPlaces,prepareGeneratedPlaces,retainedPreparedPlaces} from '../server/generation-prepared-places.mjs';
const candidate=(placeId,match='matched')=>({placeId,match,source:'provider_candidate',name:'Place',address:'Address'});
const template={tripId:'trip',baseRevision:2,fingerprint:'exact',canApprove:false,days:[{dayId:'d1',date:'2027-01-02',zone:'Europe/Madrid',stops:[{id:'$start',label:'Hotel',savedPlaceId:'hotel-id'},{id:'a',label:'Museum',proposedPlace:candidate('museum-id')},{id:'$end',label:'Hotel',requiredPlaceId:'hotel-id'}],legs:[{transitionId:'l',from:'$start',to:'a',departure:540,deadline:600,mode:'walk'}]}]};
test('prepared route selection reuses exact saved and matched stops without modifying template',()=>{
 const before=structuredClone(template),result=preparedRouteSelection(template);
 assert.deepEqual(result.missing,[]);
 assert.equal(result.selection.baseRevision,2);
 assert.equal(result.selection.fingerprint,'exact');
 assert.deepEqual(result.selection.days[0].stops.map(s=>s.placeId),['hotel-id','museum-id','hotel-id']);
 assert.ok(result.selection.days[0].stops.every(s=>s.confirmed));
 assert.deepEqual(template,before);
 assert.equal(result.selection.canApprove,undefined);
});
test('uncertain or invalid station blocks automatic route preview regardless of same-name alternatives',()=>{
 const t=structuredClone(template);
 t.days[0].stops[1].proposedPlace=candidate('museum-id','uncertain');
 t.days[0].stops[1].alternatives=[candidate('other-id')];
 assert.deepEqual(preparedRouteSelection(t),{selection:null,missing:[{dayId:'d1',stopId:'a',label:'Museum'}]});
});
test('prepared result is not reused when the original evidence changes',()=>{
 const preview={model:{days:[{id:'d1',startPlace:'Hotel',endPlace:'Hotel',items:[{id:'a',kind:'activity',place:'Museum'}]}]}};
 const original={dayId:'d1',stopId:'a',label:'Museum',originalPlace:{sourceRef:'new'},proposedPlace:null,alternatives:[]};
 const prior={...original,originalPlace:{sourceRef:'old'},proposedPlace:candidate('old-id')};
 assert.deepEqual(currentPreparedPlaces(preview,[original],[prior]),[original]);
});

test('equivalent evidence with reordered object fields retains a prepared proposal',()=>{
 const preview={model:{days:[{id:'d1',startPlace:'Hotel',endPlace:'Hotel',items:[{id:'a',kind:'activity',place:'Museum'}]}]}};
 const p={dayId:'d1',stopId:'a',label:'Museum',originalPlace:{sourceRef:'source',point:{latitude:40,longitude:2},name:'Museum'},proposedPlace:candidate('museum-id'),alternatives:[]};
 const source={...p,originalPlace:{name:'Museum',point:{longitude:2,latitude:40},sourceRef:'source'},proposedPlace:null};
 assert.deepEqual(currentPreparedPlaces(preview,[source],[p]),[p]);
});

test('a trusted published access point can serve a route preview without a provider place ID',()=>{
 const t=structuredClone(template);delete t.days[0].stops[1].proposedPlace;
 const access=[{dayId:'d1',stopId:'a',label:'Museum',point:{latitude:40,longitude:2}}];
 assert.deepEqual(preparedRouteSelection(t,access).selection.days[0].stops[1],{id:'a',label:'Museum',point:{latitude:40,longitude:2},confirmed:true});
 assert.equal(preparedRouteSelection(t,[{...access[0],label:'Other'}]).selection,null);
});

test('changed draft searches only newly introduced or changed stations, including prior zero results',async()=>{
 const preview={trip:{destination:'City'},model:{days:[{id:'d1',startPlace:'Hotel',endPlace:'Hotel',items:[{id:'a',kind:'activity',place:'City Museum'},{id:'b',kind:'activity',place:'Park'}]}]}};
 const calls=[],search=async({query},{onTransportAttempt})=>{onTransportAttempt();calls.push(query);return {status:'place_candidates',places:[]}};
 const first=await prepareGeneratedPlaces(preview,[],{search});
 assert.deepEqual(calls,['Hotel City','City Museum City','Park City']);
 const changed=structuredClone(preview);
 changed.model.days[0].items[1].place='New park';
 calls.length=0;
 const second=await prepareGeneratedPlaces(changed,[],{search,prior:first.stations});
 assert.deepEqual(calls,['New park City']);
 assert.equal(second.providerRequests,1);
 assert.equal(second.stations.some(p=>p.label==='Park'),false);
 assert.equal(retainedPreparedPlaces(changed,[],second.stations).length,4);
 calls.length=0;
 const third=await prepareGeneratedPlaces(changed,[],{search,prior:second.stations});
 assert.equal(third.providerRequests,0);
 assert.deepEqual(calls,[]);
});

test('request-local query journal retains completed and failed requests across discarded preparations',async()=>{
 const preview={trip:{destination:'City'},model:{days:[{id:'d1',startPlace:'Hotel',endPlace:'Hotel',items:[{id:'a',kind:'activity',place:'City Museum'}]}]}};
 const calls=[],reads=new Map(),search=async({query},{onTransportAttempt})=>{
  onTransportAttempt();calls.push(query);
  if(query==='City Museum City'){
   throw new Error('unknown provider outcome');
  }
  return {status:'place_candidates',places:[]};
 };
 const first=await prepareGeneratedPlaces(preview,[],{search,reads});
 assert.equal(first.providerRequests,2);
 // Simulate a stale refresh whose station results were discarded.
 const second=await prepareGeneratedPlaces(preview,[],{search,reads});
 assert.equal(second.providerRequests,0);
 assert.deepEqual(calls,['Hotel City','City Museum City']);
 assert.deepEqual(second.stations,first.stations);
 assert.equal(second.stations.find(s=>s.stopId==='a').searchOutcome,'provider_failed');
 assert.ok(currentPreparedPlaces(preview,[],second.stations).every(s=>s.searchOutcome===undefined));
});
