import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {createPartnerOfferRegistry} from '../server/partner-offers.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
test('owned trip activity offers and card agree; no provider requests, no private registry metadata',async t=>{
 const token='synthetic-partner-api-token',store=openStore(':memory:');
 const trip={id:'trip-a',revision:1,destination:'City',travelers:{adults:2,children:1},days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',startPlace:'Venue',endPlace:'Venue',start:540,end:1200,mode:'walk',activities:[{id:'activity:a',title:'Museum',place:'Venue',start:600,duration:45},{id:'other',title:'Park',place:'Venue',start:700,duration:30}]}],routes:[]};
 store.create(trip);
 const partnerOffers=createPartnerOfferRegistry({partners:[{partnerId:'p',partnerName:'Synthetic',hostname:'example.invalid',url:'https://example.invalid/reserve',isAffiliate:true,parameters:{product:'p',date:'d',adults:'a',children:'c'}}],matches:[{tripId:'trip-a',activityId:'activity:a',title:'Museum',place:'Venue',partnerId:'p',productRef:'ref',matchedBy:'operator',verifiedAt:'2026-12-01T00:00:00.000Z'}]});
 const server=createServer({store,env:{},token,partnerOffers,fetcher:async()=>{throw Error('no provider')}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(r=>server.close(r));store.close()});
 const base='http://127.0.0.1:'+server.address().port;
 async function request(path,status=200,auth=true){
  const r=await fetch(base+path,{headers:auth?{Authorization:'Bearer '+token}:{}});
  assert.equal(r.status,status,path);assert.equal(r.headers.get('cache-control'),'no-store');return r.json();
 }
 const path='/trips/trip-a/activities/activity%3Aa/offers';
 const data=await request(path);
 assertCurrentResponse('listActivityOffers',200,data);assert.equal(data.offers.length,1);
 assert.equal(data.offers[0].availability,'unknown');assert.equal(data.offers[0].price,null);
 const url=new URL(data.offers[0].deepLink);assert.equal(url.searchParams.get('d'),'2027-01-02');assert.equal(url.searchParams.get('a'),'2');
 assert.ok(!JSON.stringify(data).includes('matchedBy'));assert.ok(!JSON.stringify(data).includes('verifiedAt'));
 const model=await request('/trips/trip-a/model');assertCurrentResponse('readTripModel',200,model);
 assert.equal(model.days[0].items.find(i=>i.activityId==='activity:a').bookingState,'bookable');
 assert.equal(model.days[0].items.find(i=>i.activityId==='other').bookingState,'unknown');
 assert.deepEqual((await request('/trips/trip-a/activities/other/offers')).offers,[]);
 await request('/trips/missing/activities/activity%3Aa/offers',404);await request('/trips/trip-a/activities/missing/offers',404);await request(path,401,false);
 assert.deepEqual(store.get(trip.id),trip);
});
