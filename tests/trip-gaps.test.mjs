import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {detectTripGaps} from '../server/trip-gaps.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {assertSchema} from './contract-response-check.mjs';

const now=Date.parse('2027-01-01T08:00:00Z');
const dates=['2027-01-15','2027-01-16','2027-01-17','2027-01-18'];
const trip={id:'trip-a',revision:1,routes:[],days:dates.map((date,i)=>({id:'d'+i,date,zone:'Europe/Madrid',start:540,end:1140,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]}))};
const hotel=(startDate,endDate,extra={})=>({status:'linked',reportedState:'reported_confirmed',review:{state:'user_confirmed'},extracted:{kind:'lodging',title:'Hotel',city:'Madrid',startDate,endDate,method:'structured_markup',unverifiedFields:[]},...extra});
const gaps=(items=[],options={})=>detectTripGaps(trip,{items,now,requiresLodging:true,...options});
test('hotel checkout does not cover the checkout night and departure day is not a night',()=>{
 const result=gaps([hotel(dates[0],dates[1]),hotel(dates[2],dates[3])]);
 assertSchema('TripGaps',result);
 assert.deepEqual(result.items.map(x=>[x.kind,x.dayIds]),[['night_without_lodging',['d1']]]);
 assert.deepEqual(gaps([hotel(dates[0],dates[3])]).items,[]);
 assert.deepEqual(gaps().items[0].dayIds,['d0','d1','d2']);
});
test('unreviewed, cancelled and uncertain dates do not establish lodging coverage',()=>{
 for(const item of [hotel(dates[0],dates[3],{status:'pending_link'}),hotel(dates[0],dates[3],{reportedState:'reported_cancelled'}),hotel(dates[0],dates[3],{review:undefined,extracted:{kind:'lodging',startDate:dates[0],endDate:dates[3],unverifiedFields:['endDate']}})]){
  assert.equal(gaps([item]).items[0].kind,'lodging_missing');
 }
 const planned={...trip,lodgingPlan:{status:'user_planned',stays:[]}};
 assert.equal(detectTripGaps(planned,{now}).items[0].kind,'lodging_missing');
 assert.deepEqual(detectTripGaps(trip,{now}).items,[]);
});
test('travel gaps need explicit requirements; recorded arrival is not departure evidence',()=>{
 const result=detectTripGaps(trip,{now,transport:{requiresArrival:true,requiresDeparture:true,arrivalRecorded:true}});
 assert.deepEqual(result.items.map(x=>x.kind),['departure_missing']);
 assert.deepEqual(result.items[0].dayIds,['d3']);
 assert.deepEqual(detectTripGaps(trip,{now,transport:{requiresArrival:true,requiresDeparture:true,arrivalRecorded:true,departureRecorded:true}}).items,[]);
});
test('elapsed nights are excluded using the trip local date',()=>{
 const result=gaps([],{now:Date.parse('2027-01-16T23:30:00Z')});
 assert.deepEqual(result.items[0].dayIds,['d2']);
 assert.deepEqual(gaps([],{now:Date.parse('2027-01-18T00:00:00Z')}).items,[]);
});
test('owner-store gap read uses only linked rows assigned to the requested owner trip',t=>{
 const root=mkdtempSync(join(tmpdir(),'rihla-gaps-')),path=join(root,'db.sqlite');
 const a=openOwnedStore(path,{ownerId:'A',clock:()=>now}),b=openOwnedStore(path,{ownerId:'B',clock:()=>now}),db=new DatabaseSync(path);
 t.after(()=>{db.close();b.close();a.close();rmSync(root,{recursive:true,force:true})});
 a.create(trip);b.create({...trip,id:'trip-b'});
 const add=db.prepare('INSERT INTO owned_booking_inbox VALUES(?,?,?,?,?,?)');
 add.run('A','a-hotel',trip.id,now,'a',JSON.stringify(hotel(dates[0],dates[1])));
 add.run('A','a-unlinked',null,now,'u',JSON.stringify(hotel(dates[0],dates[3])));
 add.run('B','b-hotel','trip-b',now,'b',JSON.stringify(hotel(dates[0],dates[3])));
 assert.equal(a.getTripGaps('trip-b'),null);
 assert.equal(b.getTripGaps(trip.id),null);
 assert.deepEqual(a.getTripGaps(trip.id).items.map(i=>i.dayIds),[['d1'],['d2']]);
 assert.deepEqual(b.getTripGaps('trip-b').items,[]);
});
