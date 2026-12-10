import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openSessions} from '../server/account-sessions.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {confirmedPlacesAccess} from '../server/confirmed-places.mjs';
import {ingestBookingMail} from '../server/booking-inbox.mjs';
import {assertSchema} from './contract-response-check.mjs';
import {previewOwnedReturnPlanWithRoutes} from '../server/return-plan-owner-routing.mjs';
import {configuredReturnPlanService,createReturnPlanService} from '../server/return-plan-service.mjs';
import {writeFileSync} from 'node:fs';
import {computeRoute} from '../server/providers.mjs';
const now=Date.parse('2027-01-04T12:00:00Z'),clock=()=>now,domain='mail.rihla.invalid',key=Buffer.alloc(32,9);
const trip=id=>({id,revision:1,destination:'Istanbul',routes:[],days:[{id:'d',date:'2027-01-04',zone:'Europe/Istanbul',start:540,end:1200,startPlace:'Hotel',endPlace:'Hotel',mode:'walk',activities:[]},{id:'d2',date:'2027-01-05',zone:'Europe/Istanbul',start:540,end:1200,startPlace:'Hotel',endPlace:'Hotel',mode:'walk',activities:[]}]});
const flight={'@context':'https://schema.org','@type':'FlightReservation',reservationNumber:'RETURN',reservationStatus:'ReservationConfirmed',reservationFor:{'@type':'Flight',departureAirport:{iataCode:'IST',address:{addressLocality:'Istanbul'}},arrivalAirport:{iataCode:'RUH',address:{addressLocality:'Riyadh'}},departureTime:'2027-01-05T23:00:00+03:00',arrivalTime:'2027-01-05T23:55:00+03:00'}};
const evidence={resolvedDestination:{airport:'IST',zone:'Europe/Istanbul',placeId:'airport',label:'Synthetic airport'},defaults:{airport:{minutes:180,source:'suggested',basis:'Synthetic reserve'},route:{minutes:15,source:'suggested',basis:'Synthetic route'}},observations:[{mode:'taxi',route:{status:'provider_response',source:'Synthetic provider',retrievedAt:new Date(now).toISOString(),durationMinutes:50,distanceMeters:43000}}]};
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-return-owner-')),path=join(dir,'live.sqlite');
 const sessions=openSessions(path,{clock});sessions.provision('owner_A');sessions.provision('owner_B');
 const a=openOwnedStore(path,{ownerId:'owner_A',clock}),b=openOwnedStore(path,{ownerId:'owner_B',clock}),db=new DatabaseSync(path);
 t.after(()=>{db.close();b.close();a.close();sessions.close();rmSync(dir,{recursive:true,force:true})});
 a.create(trip('trip-a'));a.create(trip('trip-a2'));b.create(trip('trip-b'));
 const places=confirmedPlacesAccess(db,'owner_A',{clock});
 db.exec('BEGIN IMMEDIATE');
 places.replaceApproved(a.get('trip-a'),['d2'],[{dayId:'d2',stopId:'$end',label:'Hotel',placeId:'hotel-a'}]);
 db.exec('COMMIT');
 const receive=(store,scope,id,markup=flight,options={})=>{
  const recipient=store.issueBookingMailAlias(scope,domain).address;
  ingestBookingMail(db,{recipient,deliveryId:id,channel:'forward',issuerKey:'synthetic-airline',html:'<script type="application/ld+json">'+JSON.stringify(markup)+'</script>'},{domain,key,clock,...options});
  return store.listBookingInboxItems().find(item=>item.status==='pending_link'&&item.reportedState==='reported_confirmed');
 };
 const approve=(store,item,tripId)=>store.confirmBookingReview({id:item.id,tripId,baseRevision:1,reviewToken:store.readBookingReview(item.id).reviewToken,confirm:true});
 return {a,b,receive,approve};
}
test('owner preview reads approved booking and last saved place, and supports manual departure without a write',t=>{
 const {a,b,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','a');approve(a,item,'trip-a');
 const other=receive(b,'trip-b','b');approve(b,other,'trip-b');
 const before=a.exportTravelSnapshot();
 const pending=a.previewReturnPlan('trip-a',{baseRevision:1},evidence);
 assertSchema('ReturnPlanPreview',pending);
 assert.equal(pending.status,'needs_departure_details');
 assert.equal(pending.flight.bookingItemId,item.id);
 const request={baseRevision:1,bookingItemId:item.id,manualDeparture:{airport:'IST',departureAt:'2027-01-05T20:00:00Z',zone:'Europe/Istanbul'}};
 const result=a.previewReturnPlan('trip-a',request,evidence);
 assertSchema('ReturnPlanPreview',result);
 assert.equal(result.status,'ready_estimate');
 assert.equal(result.origin.placeId,'hotel-a');
 assert.equal(result.flight.evidence,'traveler_reported');
 assert.equal(result.leaveAt,'2027-01-05T15:55:00.000Z');
 assert.deepEqual(a.exportTravelSnapshot(),before);
 assert.throws(()=>b.previewReturnPlan('trip-a',request,evidence),{code:'RETURN_TRIP_NOT_FOUND',status:404});
 assert.throws(()=>a.previewReturnPlan('trip-a',{...request,baseRevision:2},evidence),{code:'RETURN_REVISION_CONFLICT',status:409});
 assert.equal(a.previewReturnPlan('trip-a',{...request,bookingItemId:other.id},evidence).status,'needs_departure_details');
});
test('request and provider context cannot inject booking evidence or another trip cancellation',t=>{
 const {a,b,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','a');approve(a,item,'trip-a');
 receive(a,'trip-a2','a2-cancel',{...flight,reservationStatus:'ReservationCancelled'});
 receive(b,'trip-b','b-cancel',{...flight,reservationStatus:'ReservationCancelled'});
 const request={baseRevision:1,bookingItemId:item.id,manualDeparture:{airport:'IST',departureAt:'2027-01-05T20:00:00Z',zone:'Europe/Istanbul'}};
 assert.equal(a.previewReturnPlan('trip-a',request,{...evidence,items:[],savedPlaces:[],now:0,segmentReviewed:()=>true}).status,'ready_estimate');
 assert.throws(()=>a.previewReturnPlan('trip-a',{...request,ownerId:'owner_B'},evidence),{code:'RETURN_INPUT_INVALID'});
 receive(a,null,'unbound-cancel',{...flight,reservationStatus:'ReservationCancelled'});
 assert.equal(a.previewReturnPlan('trip-a',request,evidence).status,'needs_departure_details');
});

test('route orchestration sends only resolved endpoints and does not trust supplied observations',async t=>{
 const {a,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','a');approve(a,item,'trip-a');
 const input={baseRevision:1,mode:'taxi',bookingItemId:item.id,manualDeparture:{airport:'IST',departureAt:'2027-01-05T20:00:00Z',zone:'Europe/Istanbul'}};
 const calls=[],route=async args=>{calls.push(args);return evidence.observations[0].route};
 const before=a.exportTravelSnapshot();
 const result=await previewOwnedReturnPlanWithRoutes(a,'trip-a',input,evidence,{route});
 assertSchema('ReturnPlanPreview',result);
 assert.deepEqual(calls,[{originPlaceId:'hotel-a',destinationPlaceId:'airport',mode:'car'}]);
 assert.equal(result.status,'ready_estimate');
 assert.equal(result.leaveAt,'2027-01-05T15:55:00.000Z');
 assert.deepEqual(a.exportTravelSnapshot(),before);
 const noAdapter=await previewOwnedReturnPlanWithRoutes(a,'trip-a',input,evidence);
 assert.equal(noAdapter.status,'route_unavailable');
 const wrongAirport=await previewOwnedReturnPlanWithRoutes(a,'trip-a',input,{...evidence,resolvedDestination:{...evidence.resolvedDestination,airport:'SAW'}},{route});
 assert.equal(wrongAirport.status,'needs_destination');
 assert.equal(calls.length,1);
});

test('asynchronous routes cannot be applied after booking or trip changes',async t=>{
 const {a,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','a');approve(a,item,'trip-a');
 const input={baseRevision:1,mode:'taxi',bookingItemId:item.id,manualDeparture:{airport:'IST',departureAt:'2027-01-05T20:00:00Z',zone:'Europe/Istanbul'}};
 const changedBooking=async()=>{
  receive(a,null,'cancel',{...flight,reservationStatus:'ReservationCancelled'});
  return evidence.observations[0].route;
 };
 await assert.rejects(previewOwnedReturnPlanWithRoutes(a,'trip-a',input,evidence,{route:changedBooking}),{code:'RETURN_CONTEXT_STALE',status:409});
 assert.equal(a.previewReturnPlan('trip-a',input,evidence).status,'needs_departure_details');
});
test('a trip revision change during a provider read rejects the stale estimate',async t=>{
 const {a,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','a');approve(a,item,'trip-a');
 const input={baseRevision:1,mode:'taxi',bookingItemId:item.id,manualDeparture:{airport:'IST',departureAt:'2027-01-05T20:00:00Z',zone:'Europe/Istanbul'}};
 const route=async()=>{
  assert.equal(a.save({...a.get('trip-a'),revision:2},1),true);
  return evidence.observations[0].route;
 };
 await assert.rejects(previewOwnedReturnPlanWithRoutes(a,'trip-a',input,evidence,{route}),{code:'RETURN_REVISION_CONFLICT',status:409});
});

test('prepare reviewed departure from stored structured ticket without retyping facts or changing booking',t=>{
 const {a,b,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','structured',flight,{includeFlightSegments:true});
 approve(a,item,'trip-a');
 const request={baseRevision:1,bookingItemId:item.id};
 const airportIdentity={airport:'IST',zone:'Europe/Istanbul',terminal:null,sourceUrl:'https://example.invalid/airports/IST'};
 const before=a.exportTravelSnapshot();
 assert.equal(a.previewReturnPlan('trip-a',request,evidence).status,'needs_departure_details');
 const review=a.prepareReturnDeparture('trip-a',request,airportIdentity);
 assert.equal(review.reviewRequired,true);
 assert.equal(review.bookingItemId,item.id);
 assert.equal(review.departureLocalDate,'2027-01-05');
 assert.equal(review.departureLocalMinute,1380);
 assert.equal(review.manualDeparture.departureAt,'2027-01-05T20:00:00.000Z');
 assert.equal(review.manualDeparture.zone,'Europe/Istanbul');
 assert.deepEqual(a.exportTravelSnapshot(),before);
 // Preview alone does not confirm the ticket. Use the existing explicit
 // manual-departure request only after the traveler accepts the prefill.
 assert.equal(a.previewReturnPlan('trip-a',request,evidence).status,'needs_departure_details');
 const accepted={...request,segmentId:review.segmentId,manualDeparture:review.manualDeparture};
 const result=a.previewReturnPlan('trip-a',accepted,evidence);
 assertSchema('ReturnPlanPreview',result);
 assert.equal(result.status,'ready_estimate');
 assert.equal(result.flight.evidence,'traveler_reported');
 assert.throws(()=>b.prepareReturnDeparture('trip-a',request,airportIdentity),{status:404});
 assert.equal(a.prepareReturnDeparture('trip-a2',request,airportIdentity),null);
 for(const bad of [{...airportIdentity,airport:'SAW'},{...airportIdentity,zone:'Europe/London'},{...airportIdentity,terminal:'T1'},{...airportIdentity,sourceUrl:null}]){
  assert.equal(a.prepareReturnDeparture('trip-a',request,bad),null);
 }
 receive(a,null,'cancel',{...flight,reservationStatus:'ReservationCancelled'});
 assert.equal(a.prepareReturnDeparture('trip-a',request,airportIdentity),null);
 assert.equal(a.previewReturnPlan('trip-a',accepted,evidence).status,'needs_departure_details');
});

test('airport lookup resolves missing destination before route without exposing reservation details',async t=>{
 const {a,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','a');approve(a,item,'trip-a');
 const input={baseRevision:1,mode:'taxi',bookingItemId:item.id,manualDeparture:{airport:'IST',departureAt:'2027-01-05T20:00:00Z',zone:'Europe/Istanbul'}};
 const calls=[],context={...evidence,resolvedDestination:undefined};
 const lookupAirport=async args=>{calls.push(args);return [{...evidence.resolvedDestination,terminal:null,sourceUrl:'https://example.invalid/airports/IST'}]};
 const route=async args=>{calls.push(args);return evidence.observations[0].route};
 const result=await previewOwnedReturnPlanWithRoutes(a,'trip-a',input,context,{lookupAirport,route});
 assertSchema('ReturnPlanPreview',result);
 assert.equal(result.status,'ready_estimate');
 assert.deepEqual(calls,[{airport:'IST',terminal:null},{originPlaceId:'hotel-a',destinationPlaceId:'airport',mode:'car'}]);
 const unresolved=await previewOwnedReturnPlanWithRoutes(a,'trip-a',input,context,{lookupAirport:async()=>[],route});
 assert.equal(unresolved.status,'needs_destination');
 assert.equal(calls.length,2);
});
test('a cancellation during airport identity lookup prevents all route reads',async t=>{
 const {a,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','a');approve(a,item,'trip-a');
 const input={baseRevision:1,mode:'taxi',bookingItemId:item.id,manualDeparture:{airport:'IST',departureAt:'2027-01-05T20:00:00Z',zone:'Europe/Istanbul'}};
 let routeCalls=0;
 const lookupAirport=async()=>{
  receive(a,null,'cancel',{...flight,reservationStatus:'ReservationCancelled'});
  return [{...evidence.resolvedDestination,terminal:null,sourceUrl:'https://example.invalid/airports/IST'}];
 };
 await assert.rejects(previewOwnedReturnPlanWithRoutes(a,'trip-a',input,{...evidence,resolvedDestination:undefined},{lookupAirport,route:async()=>{routeCalls++;return evidence.observations[0].route}}),{code:'RETURN_CONTEXT_STALE',status:409});
 assert.equal(routeCalls,0);
});

test('flight transit reads an explicit departure and rejects arrival beyond the airport reserve',async t=>{
 const {a,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','a');approve(a,item,'trip-a');
 const input={baseRevision:1,mode:'transit',bookingItemId:item.id,manualDeparture:{airport:'IST',departureAt:'2027-01-05T20:00:00Z',zone:'Europe/Istanbul'},requestedLeaveAt:'2027-01-05T15:30:00Z'};
 const calls=[];
 const transitRoute=arrival=>({...evidence.observations[0].route,durationMinutes:60,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'A'},arrivalStop:{name:'B'},departureTime:'2027-01-05T15:40:00Z',arrivalTime:arrival}}}]}]});
 const route=async args=>{calls.push(args);return transitRoute('2027-01-05T16:30:00Z')};
 const result=await previewOwnedReturnPlanWithRoutes(a,'trip-a',input,evidence,{route});
 assertSchema('ReturnPlanPreview',result);
 assert.equal(result.status,'ready_estimate');
 assert.equal(result.options[0].mode,'transit');
 assert.equal(result.options[0].leaveAt,input.requestedLeaveAt.replace('Z','.000Z'));
 assert.deepEqual(calls,[{originPlaceId:'hotel-a',destinationPlaceId:'airport',mode:'transit',departureTime:input.requestedLeaveAt}]);
 const late=await previewOwnedReturnPlanWithRoutes(a,'trip-a',input,evidence,{route:async()=>transitRoute('2027-01-05T17:10:00Z')});
 assert.equal(late.status,'route_unavailable');
 const absent={...input};delete absent.requestedLeaveAt;
 const automatic=await previewOwnedReturnPlanWithRoutes(a,'trip-a',absent,evidence,{route});
 assert.equal(automatic.status,'ready_estimate');
 assert.equal(automatic.leaveAt,'2027-01-05T15:40:00.000Z');
 assert.deepEqual(calls[1],{originPlaceId:'hotel-a',destinationPlaceId:'airport',mode:'transit',arrivalTime:'2027-01-05T16:45:00.000Z'});
 assert.equal((await previewOwnedReturnPlanWithRoutes(a,'trip-a',{...input,requestedLeaveAt:'2027-01-05T17:00:00Z'},evidence,{route})).status,'route_unavailable');
 assert.equal(calls.length,2);
});

test('arrival query uses access walking and rejects late or incomplete provider evidence',async t=>{
 const {a,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','a');approve(a,item,'trip-a');
 const input={baseRevision:1,mode:'transit',bookingItemId:item.id,manualDeparture:{airport:'IST',departureAt:'2027-01-05T20:00:00Z',zone:'Europe/Istanbul'}};
 const routeResult={...evidence.observations[0].route,durationMinutes:50,legs:[{steps:[{travelMode:'WALK',staticDuration:'600s',distanceMeters:500},{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'A'},arrivalStop:{name:'B'},departureTime:'2027-01-05T15:55:00Z',arrivalTime:'2027-01-05T16:30:00Z'}}}]}]};
 const result=await previewOwnedReturnPlanWithRoutes(a,'trip-a',input,evidence,{route:async()=>routeResult});
 assertSchema('ReturnPlanPreview',result);
 assert.equal(result.leaveAt,'2027-01-05T15:45:00.000Z');
 const incomplete={...routeResult,legs:[]};
 assert.equal((await previewOwnedReturnPlanWithRoutes(a,'trip-a',input,evidence,{route:async()=>incomplete})).status,'route_unavailable');
 const late={...routeResult,durationMinutes:90};
 assert.equal((await previewOwnedReturnPlanWithRoutes(a,'trip-a',input,evidence,{route:async()=>late})).status,'route_unavailable');
});

test('configured service prepares ticket and routes after explicit confirmation',async t=>{
 const {a,b,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','service',flight,{includeFlightSegments:true});
 approve(a,item,'trip-a');
 const dir=mkdtempSync(join(tmpdir(),'rihla-return-config-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const registry=join(dir,'airports.json'),catalog=join(dir,'airports.csv');
 const airport={airport:'IST',terminal:null,placeId:'airport',zone:'Europe/Istanbul',label:'Synthetic airport',sourceUrl:'https://example.invalid/IST'};
 writeFileSync(registry,JSON.stringify([airport]));
 writeFileSync(catalog,'ident,type,name,iata_code,iso_country,municipality,latitude_deg,longitude_deg,scheduled_service\nSYN,large_airport,Synthetic airport,IST,TR,Istanbul,41,28,yes\n');
 const calls=[],env={GOOGLE_MAPS_API_KEY:'synthetic',RIHLA_AIRPORT_REGISTRY_FILE:registry,RIHLA_AIRPORT_CANDIDATES_FILE:catalog};
 const fetcher=async url=>{calls.push(url);return new Response(JSON.stringify({id:'airport',types:['airport'],timeZone:{id:'Europe/Istanbul'}}))};
 const route=async input=>{calls.push(input);return evidence.observations[0].route};
 const service=configuredReturnPlanService({env,fetcher,route});
 const input={baseRevision:1,bookingItemId:item.id,mode:'taxi'},before=a.exportTravelSnapshot();
 assert.equal(calls.length,0);
 const prepared=await service.prepare(a,'trip-a',input);
 assert.equal(prepared.preview.status,'needs_departure_details');
 assert.equal(prepared.departureReview.reviewRequired,true);
 assert.equal(calls.length,1);
 const accepted={...input,segmentId:prepared.departureReview.segmentId,manualDeparture:prepared.departureReview.manualDeparture};
 const result=await service.preview(a,'trip-a',accepted,{defaults:evidence.defaults});
 assertSchema('ReturnPlanPreview',result);
 assert.equal(result.status,'ready_estimate');
 assert.equal(result.leaveAt,'2027-01-05T15:55:00.000Z');
 assert.deepEqual(calls[2],{originPlaceId:'hotel-a',destinationPlaceId:'airport',mode:'car'});
 assert.deepEqual(a.exportTravelSnapshot(),before);
 await assert.rejects(service.prepare(b,'trip-a',input),{status:404});
 const fallback=configuredReturnPlanService({env:{RIHLA_AIRPORT_CANDIDATES_FILE:catalog},fetcher,route});
 const unresolved=await fallback.prepare(a,'trip-a',input);
 assert.equal(unresolved.departureReview,null);
 assert.equal(unresolved.airportCandidates[0].reviewRequired,true);
 assert.equal((await fallback.preview(a,'trip-a',accepted,{defaults:evidence.defaults})).status,'needs_destination');
 receive(a,null,'cancel',{...flight,reservationStatus:'ReservationCancelled'});
 assert.equal((await service.prepare(a,'trip-a',input)).departureReview,null);
 assert.equal(calls.length,3);
});
test('service discards identity after booking change during lookup',async t=>{
 const {a,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','service',flight,{includeFlightSegments:true});
 approve(a,item,'trip-a');
 const service=createReturnPlanService({lookupAirport:async()=>{
  receive(a,null,'cancel',{...flight,reservationStatus:'ReservationCancelled'});
  return [{airport:'IST',terminal:null,zone:'Europe/Istanbul',sourceUrl:'https://example.invalid/IST'}];
 }});
 await assert.rejects(service.prepare(a,'trip-a',{baseRevision:1,bookingItemId:item.id}),{code:'RETURN_CONTEXT_STALE',status:409});
});

test('explicit ground preview keeps linked flight unchanged and rejects conflicting flight fields',async t=>{
 const {a,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','ground',flight,{includeFlightSegments:true});
 approve(a,item,'trip-a');
 const before=a.exportTravelSnapshot(),calls=[];
 const service=createReturnPlanService({lookupAirport:async()=>{throw new Error('ground must not query airport')},route:async input=>{calls.push(input);return evidence.observations[0].route}});
 const input={baseRevision:1,returnKind:'ground',mode:'taxi',destination:{kind:'selected_place',placeId:'home'}};
 const prepared=await service.prepare(a,'trip-a',input);
 assert.equal(prepared.preview.flight,null);
 assert.equal(prepared.departureReview,null);
 assert.deepEqual(prepared.airportCandidates,[]);
 const result=await service.preview(a,'trip-a',input,{defaults:evidence.defaults,resolvedDestination:{placeId:'home',label:'Home'}});
 assert.equal(result.status,'ready_estimate');
 assert.equal(result.flight,null);
 assert.equal(result.recommendedAirportArrivalAt,null);
 assert.equal(calls.length,1);
 assert.deepEqual(a.exportTravelSnapshot(),before);
 await assert.rejects(service.prepare(a,'trip-a',{...input,bookingItemId:item.id}),{code:'RETURN_INPUT_INVALID',status:400});
});
test('explicit airport selection routes only after checking place and ticket compatibility',async t=>{
 const {a,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','manual-airport');approve(a,item,'trip-a');
 const calls=[],lookups=[];
 const service=createReturnPlanService({lookupSelectedAirport:async input=>{lookups.push(input);return {placeId:input.placeId,zone:'Europe/Istanbul',types:['airport'],label:'Selected airport'}},route:async input=>{calls.push(input);return evidence.observations[0].route}});
 const request={baseRevision:1,mode:'taxi',bookingItemId:item.id,manualDeparture:{airport:'IST',departureAt:'2027-01-05T20:00:00Z',zone:'Europe/Istanbul'},destination:{kind:'selected_airport',placeId:'selected-airport',airport:'IST',terminal:null,confirm:true}};
 const result=await service.preview(a,'trip-a',request,{defaults:evidence.defaults});
 assert.equal(result.status,'ready_estimate');
 assert.equal(result.destination.placeId,'selected-airport');
 assert.deepEqual(lookups,[{placeId:'selected-airport'}]);
 assert.equal(calls.length,1);
 const wrong={...request,destination:{...request.destination,airport:'SAW'}};
 assert.equal((await service.preview(a,'trip-a',wrong,{defaults:evidence.defaults})).status,'needs_destination');
 assert.equal(lookups.length,1);
 assert.equal(calls.length,1);
 const wrongZone=createReturnPlanService({lookupSelectedAirport:async()=>({placeId:'selected-airport',zone:'Asia/Riyadh',types:['airport'],label:'Wrong zone'}),route:async()=>{throw new Error('must not route')}});
 assert.equal((await wrongZone.preview(a,'trip-a',request,{defaults:evidence.defaults})).status,'needs_destination');
 await assert.rejects(service.preview(a,'trip-a',{...request,destination:{...request.destination,confirm:false}},{defaults:evidence.defaults}),{code:'RETURN_INPUT_INVALID',status:400});
});

test('unified return response matches approved contract and configured explicit airport adapter is opt-in',async t=>{
 const {a,receive,approve}=fixture(t);
 const item=receive(a,'trip-a','unified',flight,{includeFlightSegments:true});
 approve(a,item,'trip-a');
 const calls=[],fetcher=async (url,options)=>{
  calls.push({url,mask:options.headers['X-Goog-FieldMask']});
  return new Response(JSON.stringify({id:'chosen',types:['airport'],timeZone:{id:'Europe/Istanbul'},displayName:{text:'Chosen airport'}}));
 };
 const route=async()=>evidence.observations[0].route;
 const env={GOOGLE_MAPS_API_KEY:'synthetic'};
 const request={baseRevision:1,mode:'taxi',bookingItemId:item.id,manualDeparture:{airport:'IST',departureAt:'2027-01-05T20:00:00Z',zone:'Europe/Istanbul'},destination:{kind:'selected_airport',placeId:'chosen',airport:'IST',terminal:null,confirm:true}};
 const disabled=configuredReturnPlanService({env,fetcher,route});
 const no=await disabled.evaluate(a,'trip-a',request,{defaults:evidence.defaults});
 assertSchema('ReturnPlanPreview',no);
 assert.equal(no.status,'needs_destination');
 assert.equal(calls.length,0);
 const service=configuredReturnPlanService({env,fetcher,route,allowSelectedAirportLookup:true});
 const ready=await service.evaluate(a,'trip-a',request,{defaults:evidence.defaults});
 assertSchema('ReturnPlanPreview',ready);
 assert.equal(ready.status,'ready_estimate');
 assert.equal(ready.destination.placeId,'chosen');
 assert.equal(ready.departureReview,null);
 assert.deepEqual(ready.airportCandidates,[]);
 assert.equal(calls.length,1);
 const incomplete=await service.evaluate(a,'trip-a',{baseRevision:1,bookingItemId:item.id},{defaults:evidence.defaults});
 assertSchema('ReturnPlanPreview',incomplete);
 assert.equal(incomplete.status,'needs_departure_details');
 assert.equal(calls.length,1);
});

test('configured defaults and selected ground endpoints work without retyping a linked flight',async t=>{
 const {a}=fixture(t);
 const calls=[],fetcher=async (url,options)=>{
  calls.push({url,mask:options.headers['X-Goog-FieldMask']});
  return new Response(JSON.stringify({id:'home'}));
 };
 const service=configuredReturnPlanService({env:{GOOGLE_MAPS_API_KEY:'synthetic',RIHLA_RETURN_ROUTE_MINUTES:'20'},fetcher,allowSelectedPlaceLookup:true,route:async()=>evidence.observations[0].route});
 const result=await service.evaluate(a,'trip-a',{baseRevision:1,returnKind:'ground',destination:{kind:'selected_place',placeId:'home'},mode:'taxi'});
 assertSchema('ReturnPlanPreview',result);
 assert.equal(result.status,'ready_estimate');
 assert.equal(result.destination.placeId,'home');
 assert.equal(result.buffers[0].minutes,20);
 assert.equal(result.buffers[0].source,'suggested');
 assert.equal(calls.length,1);
 assert.equal(calls[0].mask,'id');
});
test('home lookup uses owner preference and rejects another country',async t=>{
 const {a}=fixture(t);
 a.replacePreferences({...a.getPreferences(),homeBase:{city:'Riyadh',country:'Saudi Arabia'}});
 const calls=[],route=async()=>evidence.observations[0].route;
 const service=createReturnPlanService({defaults:evidence.defaults,lookupHomeBase:async input=>{calls.push(input);return {...input,placeId:'home',label:'Riyadh'}},route});
 const input={baseRevision:1,returnKind:'ground',mode:'taxi'};
 const result=await service.evaluate(a,'trip-a',input);
 assert.equal(result.status,'ready_estimate');
 assert.deepEqual(calls,[{city:'Riyadh',country:'Saudi Arabia'}]);
 const wrong=createReturnPlanService({defaults:evidence.defaults,lookupHomeBase:async()=>({city:'Riyadh',country:'Other',placeId:'wrong',label:'Wrong'}),route});
 assert.equal((await wrong.evaluate(a,'trip-a',input)).status,'needs_destination');
});

test('configured return route receives the shared ledger and abort signal',async t=>{
 const {a}=fixture(t);
 const controller=new AbortController(),ledger={},calls=[];
 const service=configuredReturnPlanService({env:{},ledger,signal:controller.signal,route:async (input,context)=>{
  calls.push({input,context});return evidence.observations[0].route;
 }});
 const result=await service.evaluate(a,'trip-a',{baseRevision:1,returnKind:'ground',destination:{kind:'selected_place',placeId:'home'},mode:'taxi'},{resolvedDestination:{placeId:'home',label:'Home'}});
 assert.equal(result.status,'ready_estimate');
 assert.equal(calls.length,1);
 assert.equal(calls[0].context.ledger,ledger);
 assert.equal(calls[0].context.signal,controller.signal);
});

test('route provider charges the injected ledger and does not dispatch an aborted request',async ()=>{
 const events=[],controller=new AbortController();
 const ledger={reserve(provider,operation){events.push([provider,operation]);return {attemptId:'synthetic'}},finish(id,status){events.push([id,status])}};
 let calls=0;
 const fetcher=async ()=>{calls++;return new Response(JSON.stringify({routes:[{duration:'60s',distanceMeters:100}]}))};
 const input={originPlaceId:'hotel-a',destinationPlaceId:'home',mode:'car'};
 const options={env:{GOOGLE_MAPS_API_KEY:'synthetic',RIHLA_ROUTES_DAILY_LIMIT:'10'},fetcher,ledger,signal:controller.signal};
 const result=await computeRoute(input,options);
 assert.equal(result.status,'provider_response');
 assert.deepEqual(events,[['routes','compute_route'],['synthetic','response']]);
 controller.abort();
 await assert.rejects(computeRoute(input,options),{name:'AbortError'});
 assert.equal(calls,1);
 assert.equal(events.length,2);
});
