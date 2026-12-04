import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openRecommendationLedger} from '../server/recommendation-ledger.mjs';
import {createRecommendationDelivery} from '../server/recommendation-delivery.mjs';
import {createServer} from '../server/index.mjs';
import {openStore} from '../server/store.mjs';

const now=Date.parse('2027-01-01T00:00:00Z');
const index={version:1,policies:[{id:'local',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:false}]};
const policy={version:1,engineVersions:['fixture_v1'],grants:[
 {id:'licensed',mode:'identity',indexPolicyId:'local',permissionBasis:'synthetic explicit rights',approvedUntil:'2027-12-31T00:00:00Z',retentionDays:7},
 {id:'counts',mode:'aggregate',permissionBasis:'synthetic explicit aggregate rights',approvedUntil:'2027-12-31T00:00:00Z',retentionDays:7}
]};
const publicCard={name:'Public Park',place:'Public Venue',source:{url:'https://example.org/culture/park'}};
const observation={version:1,venues:[{policyId:'local',sourceKey:'park',destination:'City',name:'Public Park',aliases:[],city:'City',country:'ES',sourceUrl:publicCard.source.url,checkedAt:'2027-01-01T00:00:00Z'}],sessions:[]};
const resolveResearch=c=>c.name===publicCard.name&&c.place===publicCard.place&&c.sourceUrls.includes(publicCard.source.url)?{grantId:'licensed',observation}:null;
const editor={id:'editor',roles:['library_editor']};
function setup(t,options={}){
 const dir=mkdtempSync(join(tmpdir(),'rihla-delivery-')),path=join(dir,'ledger.sqlite');
 const ledger=openRecommendationLedger(path,policy,index,{clock:()=>now}),outcomes=[];
 t.after(()=>{ledger.close();rmSync(dir,{recursive:true,force:true})});
 return {ledger,outcomes,delivery:createRecommendationDelivery({ledger,engineVersion:'fixture_v1',resolveResearch,nearbyAggregateGrantId:'counts',onOutcome:e=>outcomes.push(e),...options})};
}
function attach(delivery,path,data,status=200,method='POST'){
 const res=new EventEmitter();delivery.attach(res,{path,data,status,method});return res;
}
test('only successful completed response counts; never the raw text or internal search results',t=>{
 const {ledger,delivery}=setup(t);
 const payload={status:'cited_candidates',cards:[publicCard,{name:'Unlicensed',place:'Other',source:{url:'https://other.example.org/place'}}],internalCandidates:[publicCard],text:'PRIVATE_QUERY'};
 const interrupted=attach(delivery,'/research/activities',payload);interrupted.emit('close');
 assert.equal(ledger.reviewQueue(editor).identifiedDeliveries,0);
 attach(delivery,'/research',payload).emit('finish');
 attach(delivery,'/research/activities',payload,422).emit('finish');
 assert.equal(ledger.reviewQueue(editor).identifiedDeliveries,0);
 const sent=attach(delivery,'/research/activities',payload);
 assert.equal(ledger.reviewQueue(editor).identifiedDeliveries,0);
 sent.emit('finish');sent.emit('finish');
 const q=ledger.reviewQueue(editor);assert.equal(q.identifiedDeliveries,1);assert.ok(!JSON.stringify(q).includes('PRIVATE_QUERY'));assert.ok(!JSON.stringify(q).includes('Unlicensed'));
});
test('nearby aggregate delivery never passes provider identity or private origin to resolver',t=>{
 let calls=0;const {ledger,delivery}=setup(t,{resolveResearch:()=>{calls++;throw Error('not permitted')}});
 const res=attach(delivery,'/discover/nearby',{status:'nearby_candidates',source:'Google Maps',places:[{name:'SECRET_PROVIDER_PLACE',placeId:'SECRET_PROVIDER_ID',address:'PRIVATE_ADDRESS'}],origin:'PRIVATE_ORIGIN'});
 res.emit('finish');const q=ledger.reviewQueue(editor);
 assert.equal(q.aggregateOnlyDeliveries,1);assert.equal(q.distinctIdentities,0);assert.equal(calls,0);assert.ok(!JSON.stringify(q).includes('SECRET'));
});
test('optional recording errors cannot propagate to HTTP delivery',()=>{
 const outcomes=[],delivery=createRecommendationDelivery({ledger:{recordDelivered(){throw Error('PRIVATE_FAILURE')}},engineVersion:'fixture_v1',nearbyAggregateGrantId:'counts',onOutcome:e=>outcomes.push(e)});
 const res=attach(delivery,'/discover/nearby',{status:'nearby_candidates',source:'Google Maps',places:[{}]});
 assert.doesNotThrow(()=>res.emit('finish'));assert.deepEqual(outcomes,[{surface:'discovery',status:'record_failed'}]);
});
test('actual generation endpoint records scheduled public activity only, not withheld or fixed personal appointment',async t=>{
 const {ledger,delivery}=setup(t),store=openStore(':memory:'),token='test-recommendation-token-1234';
 const date='2027-01-02',candidate={id:'a',name:publicCard.name,place:publicCard.place,status:'tentative_review_window',planningVisitMinutes:45,planningWindows:{[date]:{start:'10:00',end:'18:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[{url:publicCard.source.url,field:'venue',value:publicCard.place}]};
 let calls=0;
 const server=createServer({store,token,env:{},planningClock:()=>now,recommendationDelivery:delivery,generationResearcher:async()=>{calls++;return {activities:[candidate,{...candidate,id:'withheld',status:'pending',issues:['CLOSED']}],preview:{trip:{days:[]}}}}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const url='http://127.0.0.1:'+server.address().port+'/itineraries/generate';
  const raw={requestId:'11111111-1111-4111-8111-111111111111',destination:'City',startDate:date,endDate:date,planning:{basePlace:'PRIVATE_HOME',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},fixedAppointments:[{date,title:'PRIVATE_APPOINTMENT',place:'PRIVATE_PLACE',start:840,duration:60}],consent:true};
  const post=auth=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(raw)});
  const denied=await post(false);assert.equal(denied.status,401);await denied.json();assert.equal(ledger.reviewQueue(editor).identifiedDeliveries,0);
  const r=await post(true);assert.equal(r.status,200);const data=await r.json();assert.equal(data.withheld.length,1);assert.equal(calls,1);
  const q=ledger.reviewQueue(editor);assert.equal(q.identifiedDeliveries,1);assert.equal(q.bySurface.itinerary,1);assert.ok(!JSON.stringify(q).includes('PRIVATE_'));
 }finally{await new Promise(r=>server.close(r));store.close()}
});

test('conditional alternatives are counted only on their explicit response, never private replan or raw withheld list',async t=>{
 const {ledger,delivery}=setup(t),store=openStore(':memory:'),token='test-alternative-token-1234';
 const date='2027-01-02',requestId='22222222-2222-4222-8222-222222222222';
 const record={id:'a',name:publicCard.name,place:publicCard.place,status:'pending',issues:['OPENING_HOURS'],directCandidateDates:[date],sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},fields:[{url:publicCard.source.url,field:'venue',value:publicCard.place}]};
 const alternative={activityId:'a',name:record.name,place:record.place,dates:[date,'2027-01-03'],reason:'OPENING_HOURS',status:'conditional_alternative',scheduleConfirmed:false};
 const server=createServer({store,token,env:{},planningClock:()=>now,recommendationDelivery:delivery,generationResearcher:async()=>({activities:[record,{...record,id:'b',name:'Unreviewed internal',place:'Other'}],alternatives:[alternative,{...alternative,activityId:'b',name:'Forged mismatch'},{...alternative}],preview:{trip:{days:[]}}})});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+server.address().port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const raw={requestId,destination:'City',startDate:date,endDate:date,planning:{basePlace:'PRIVATE_HOME',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},consent:true};
  const gen=await fetch(base+'/itineraries/generate',{method:'POST',headers,body:JSON.stringify(raw)});
  assert.equal(gen.status,200);await gen.json();
  assert.equal(ledger.reviewQueue(editor).identifiedDeliveries,0);
  const url=base+'/itineraries/'+requestId+'/alternatives';
  const denied=await fetch(url);assert.equal(denied.status,401);await denied.json();
  assert.equal(ledger.reviewQueue(editor).identifiedDeliveries,0);
  const r=await fetch(url,{headers});assert.equal(r.status,200);
  const data=await r.json();assert.equal(data.cards.length,1);assert.deepEqual(data.cards[0].dates,[date]);assert.equal(data.cards[0].scheduleConfirmed,false);assert.equal(data.canApprove,false);
  assert.ok(!JSON.stringify(data).includes('PRIVATE_HOME'));assert.ok(!JSON.stringify(data).includes('Unreviewed internal'));
  const q=ledger.reviewQueue(editor);assert.equal(q.identifiedDeliveries,1);assert.equal(q.bySurface.alternative,1);
  assert.equal(store.list().length,0);
  attach(delivery,'/trips/'+requestId+'/active-replan',{status:'active_replan_ready',remaining:[{title:publicCard.name,place:publicCard.place}],cards:data.cards}).emit('finish');
  assert.equal(ledger.reviewQueue(editor).identifiedDeliveries,1);
 }finally{await new Promise(r=>server.close(r));store.close()}
});
