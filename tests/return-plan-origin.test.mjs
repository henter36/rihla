import test from 'node:test';
import assert from 'node:assert/strict';
import {returnOrigin} from '../server/return-plan-origin.mjs';
const trip={id:'t1',days:[{id:'d1',date:'2027-01-04',startPlace:'First hotel',endPlace:'Last hotel'},{id:'d2',date:'2027-01-05',startPlace:'Last hotel',endPlace:'Last hotel'}],lodgingPlan:{stays:[{place:'Last hotel',checkOutDate:'2027-01-05'}]}};
const saved=[{dayId:'d2',stopId:'$end',label:'Last hotel',placeId:'last-id'}];
const booking={status:'linked',review:{state:'user_confirmed',tripId:'t1'},reportedState:'reported_confirmed',extracted:{kind:'lodging',title:'New hotel',city:'Madrid',startDate:'2027-01-04',endDate:'2027-01-05'}};
test('last planned stay uses only matching confirmed station identity; linked newer lodging takes precedence',()=>{
 assert.deepEqual(returnOrigin(trip,{saved}),{point:{label:'Last hotel',source:'planned_lodging',placeId:'last-id'}});
 assert.deepEqual(returnOrigin(trip,{items:[booking],saved}),{point:{label:'New hotel',source:'confirmed_linked_lodging',placeId:null}});
 assert.deepEqual(returnOrigin(trip,{items:[{...booking,review:{...booking.review,tripId:'other'}}],saved}),returnOrigin(trip,{saved}));
 assert.equal(returnOrigin(trip,{saved:[...saved,{dayId:'d2',stopId:'$start',label:'Last hotel',placeId:'different-id'}]}).point.placeId,null);
});
test('contradictory linked lodging or cancellation needs clarification instead of inventing an origin',()=>{
 assert.equal(returnOrigin(trip,{items:[booking,{...booking,extracted:{...booking.extracted,title:'Different hotel'}}]}),null);
 assert.equal(returnOrigin(trip,{items:[booking,{...booking,reportedState:'reported_cancelled'}]}),null);
});
test('explicit current location and resolved place are optional; location is not exposed in public point',()=>{
 const choice={kind:'current_location',locationConsent:true,latitude:24.7,longitude:46.7};
 const before=structuredClone(trip);
 assert.deepEqual(returnOrigin(trip,{choice}),{point:{label:'موقعي الحالي',source:'current_location',placeId:null},location:{latitude:24.7,longitude:46.7}});
 assert.equal(returnOrigin(trip,{choice:{...choice,locationConsent:false}}),null);
 assert.equal(returnOrigin(trip,{choice:{...choice,latitude:91}}),null);
 assert.equal(returnOrigin(trip,{choice:{kind:'selected_place',placeId:'chosen'},selected:null}),null);
 assert.equal(returnOrigin(trip,{choice:{kind:'selected_place',placeId:'chosen'},selected:{placeId:'other',label:'Other'}}),null);
 assert.deepEqual(returnOrigin(trip,{choice:{kind:'selected_place',placeId:'chosen'},selected:{placeId:'chosen',label:'Chosen'}}),{point:{label:'Chosen',source:'selected_place',placeId:'chosen'}});
 assert.deepEqual(trip,before);
});
