import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/store.mjs';
import {openFixturePublicIndex} from '../server/public-index.mjs';
import {createLibraryOfferRegistry} from '../server/partner-offers.mjs';
import {projectTrip} from '../server/trip-model.mjs';
import {localInstant} from '../server/research-transport.mjs';
import {createServer} from '../server/index.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';

const initial=Date.parse('2027-01-02T08:00:00Z');
const policy={version:1,policies:[{id:'fixture',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic fixture',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:false}]};
const editor={id:'editor',roles:['library_editor']};
const approver={id:'approver',roles:['library_approver']};
const partner={partnerId:'p',partnerName:'Synthetic',hostname:'example.invalid',url:'https://example.invalid/reserve',isAffiliate:true,parameters:{product:'p'}};
const trip={id:'c4-integration',revision:1,destination:'City',travelers:{adults:2,children:1},days:[{
 id:'d1',date:'2027-01-03',zone:'Europe/Madrid',start:540,end:1080,startPlace:'Base',endPlace:'Base',mode:'walk',
 activities:[
  {id:'a',title:'Museum',place:'Museum',start:600,duration:30},
  {id:'b',title:'Train',place:'Station',start:720,duration:30,fixed:true,bookingKey:'["test","ref"]',bookingEvidence:'user'},
  {id:'c',title:'Gallery',place:'Gallery',start:810,duration:30},
  {id:'d',title:'Park',place:'Park',start:900,duration:30}
 ]
}],routes:[]};
const reviewed={tripId:trip.id,revision:1,dayId:'d1',date:'2027-01-03',activityId:'a',title:'Museum',place:'Museum',start:600,duration:30,policy:'not_required',authority:'organizer_confirmed',url:'https://example.org/culture/museum',dossierRef:'dossier-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',reviewer:'editor',approver:'approver',reviewedAt:new Date(initial).toISOString(),expiresAt:new Date(initial+3600000).toISOString()};
function routeRecords(){
 const day=projectTrip(trip).days[0];
 return day.items.filter(i=>i.kind==='transition').map(i=>({
  tripId:trip.id,revision:trip.revision,dayId:day.id,date:day.date,zone:day.zone,transitionId:i.id,
  from:i.from,to:i.to,mode:i.mode,departure:i.earliestDeparture,deadline:i.arrivalDeadline,
  departureTime:localInstant(day.date,i.earliestDeparture,day.zone),minutes:10,arrival:i.earliestDeparture+15,walkMeters:100,evidence:'provider',
  checkedAt:new Date(initial).toISOString(),expiresAt:new Date(initial+600000).toISOString()
 }));
}
function bookingStates(model){
 return Object.fromEntries(model.days[0].items.filter(i=>i.activityId).map(i=>[i.activityId,i.bookingState]));
}
async function read(base,token,path,operation){
 const response=await fetch(base+path,{headers:{Authorization:'Bearer '+token}});
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'no-store');
 const body=await response.json();
 assertCurrentResponse(operation,200,body);
 return body;
}
test('C4: reviewed library match, organizer evidence and current transfers compose without changing the trip',async t=>{
 let now=initial;
 const dir=mkdtempSync(join(tmpdir(),'rihla-c4-integration-'));
 const db=openFixturePublicIndex(join(dir,'index.sqlite'),policy,{clock:()=>now});
 const store=openStore(':memory:');
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 t.after(()=>store.close());
 store.create(trip);
 const itemId=db.importBatch({version:1,venues:[{policyId:'fixture',sourceKey:'gallery',destination:'City',name:'Gallery',aliases:[],city:'City',country:'ES',sourceUrl:'https://example.org/culture/gallery',checkedAt:new Date(now).toISOString()}],sessions:[]}).venues[0];
 const pending=db.stagePartnerMatch(editor,{itemId,partnerId:'p',productRef:'gallery-product',dossierRef:'dossier-'+randomUUID()});
 const partnerOffers=createLibraryOfferRegistry({partners:[partner],bindings:[{tripId:trip.id,activityId:'c',title:'Gallery',place:'Gallery',destination:'City',itemId}],lookupApproved:ids=>db.approvedPartnerMatches(ids)});
 const records=routeRecords(),token='synthetic-c4-integration-token';
 const server=createServer({store,env:{},token,partnerOffers,planningClock:()=>now,readReviewedBookingPolicies:()=>[reviewed],readCurrentRouteEvidence:()=>({records,walkBudgetKm:1}),fetcher:async()=>{throw Error('provider calls forbidden in this test')}});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port,modelPath='/trips/'+trip.id+'/model',offersPath='/trips/'+trip.id+'/activities/c/offers';
 const pendingModel=await read(base,token,modelPath,'readTripModel');
 assert.deepEqual(bookingStates(pendingModel),{a:'not_required',b:'confirmed',c:'unknown',d:'unknown'});
 assert.deepEqual((await read(base,token,offersPath,'listActivityOffers')).offers,[]);
 db.decidePartnerMatch(approver,pending.id,{decision:'approve',confirmMatch:true});
 const approved=await read(base,token,modelPath,'readTripModel');
 assert.deepEqual(bookingStates(approved),{a:'not_required',b:'confirmed',c:'bookable',d:'unknown'});
 assert.ok(approved.days[0].feasibility.score>0&&approved.days[0].feasibility.score<=100);
 const visit=approved.days[0].items.find(i=>i.activityId==='a');
 assert.equal(visit.verifiedAt,reviewed.reviewedAt);
 assert.ok(visit.sourceRefs.every(id=>approved.sources.some(s=>s.id===id)));
 assert.ok(visit.sourceRefs.length>0);
 assert.ok(!JSON.stringify(approved).includes(reviewed.dossierRef));
 const offers=await read(base,token,offersPath,'listActivityOffers');
 assert.equal(offers.offers.length,1);
 assert.equal(offers.offers[0].availability,'unknown');
 assert.equal(offers.offers[0].price,null);
 db.revokePartnerMatch(approver,pending.id);
 const revoked=await read(base,token,modelPath,'readTripModel');
 assert.deepEqual(bookingStates(revoked),{a:'not_required',b:'confirmed',c:'unknown',d:'unknown'});
 assert.deepEqual((await read(base,token,offersPath,'listActivityOffers')).offers,[]);
 now=initial+600000;
 const stale=await read(base,token,modelPath,'readTripModel');
 assert.equal(stale.days[0].feasibility.score,null);
 assert.ok(stale.days[0].feasibility.reasons.some(r=>r.code==='CURRENT_ROUTE_EVIDENCE_MISSING'));
 now=initial+3600000;
 const expired=await read(base,token,modelPath,'readTripModel');
 assert.deepEqual(bookingStates(expired),{a:'unknown',b:'confirmed',c:'unknown',d:'unknown'});
 assert.deepEqual(store.get(trip.id),trip);
});
