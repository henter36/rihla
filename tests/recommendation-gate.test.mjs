import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRecommendationGate} from '../server/recommendation-gate.mjs';
import {openFixturePublicIndex as openPublicIndex} from '../server/public-index.mjs';
import {openStore} from '../server/store.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {nearbyDiscovery} from '../server/nearby-discovery.mjs';
import {researchActivities} from '../server/research-plan.mjs';
import {createServer} from '../server/index.mjs';

const now=Date.parse('2027-01-01T00:00:00Z'),date='2027-01-02';
const policy={version:1,policies:[{id:'local',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic rights only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true}]};
const editor={id:'editor',roles:['library_editor']},approver={id:'approver',roles:['library_approver']};
const src=k=>'https://example.org/culture/'+k;
const venue=k=>({policyId:'local',sourceKey:k,destination:'City',name:'Park '+k,aliases:[],city:'City',country:'ES',sourceUrl:src(k),checkedAt:'2027-01-01T00:00:00Z'});
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-gate-')),index=openPublicIndex(join(dir,'public.sqlite'),policy,{clock:()=>now}),store=openStore(':memory:');
 t.after(()=>{store.close();index.close();rmSync(dir,{recursive:true,force:true})});
 const keys=['a','b','c'],ids=index.importBatch({version:1,venues:keys.map(venue),sessions:[]}).venues;
 const resolveResearch=x=>{assert.deepEqual(Object.keys(x).sort(),['name','place','sourceUrls']);const i=keys.findIndex(k=>x.name==='Park '+k&&x.place==='Venue '+k&&x.sourceUrls.includes(src(k)));return i<0?null:[ids[i]]};
 const resolveNearby=x=>{assert.deepEqual(Object.keys(x).sort(),['placeId','provider']);const i=keys.indexOf(x.placeId);return i<0?null:[ids[i]]};
 const gate=createRecommendationGate({index,resolveResearch,resolveNearby});
 const exclude=k=>{const p=index.proposeExclusion(editor,{itemId:ids[keys.indexOf(k)],reason:'safety_review',until:'2027-01-03T00:00:00Z'});index.decideExclusion(approver,p.id,{decision:'approve',confirmScope:true});return p.id};
 return {index,store,gate,exclude,ids};
}
const card=k=>({id:k,name:'Park '+k,place:'Venue '+k,status:'tentative_review_window',planningVisitMinutes:45,planningWindows:{[date]:{start:'10:00',end:'18:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[{url:src(k),field:'venue',value:'Venue '+k}]});
const pending={...card('c'),status:'pending',issues:['OPENING_HOURS'],directCandidateDates:[date]};
const result={activities:[card('a'),card('b'),pending],preview:{trip:{days:[]}},alternatives:[{activityId:'c',name:pending.name,place:pending.place,dates:[date],reason:'OPENING_HOURS',status:'conditional_alternative',scheduleConfirmed:false}]};
const request={requestId:'11111111-1111-4111-8111-111111111111',destination:'City',startDate:date,endDate:date,planning:{basePlace:'PRIVATE_HOME',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},fixedAppointments:[{date,title:'Park a',place:'PRIVATE_APPOINTMENT',start:900,duration:30}],consent:true};
test('gate requires exact evidence and does not infer exclusion from matching name; malformed resolver fails closed',t=>{
 const h=setup(t);h.exclude('a');
 assert.equal(h.gate.research(card('a')),'excluded');
 assert.equal(h.gate.research({...card('a'),fields:[]}), 'unknown');
 assert.equal(h.gate.research({...card('a'),place:'Other branch'}),'unknown');
 const invalid=createRecommendationGate({index:h.index,resolveResearch:()=>['bad-id'],resolveNearby:()=>{throw Error('registry failed')}});
 assert.throws(()=>invalid.research(card('a')),{code:'RECOMMENDATION_GATE_UNAVAILABLE'});
 assert.throws(()=>invalid.nearby('a'),{code:'RECOMMENDATION_GATE_UNAVAILABLE'});
});
test('generated schedule filters excluded public recommendations and preserves personal fixed appointment',async t=>{
 const h=setup(t);h.exclude('a');
 const g=createItineraryGeneration({store:h.store,clock:()=>now,researcher:async()=>result,recommendationGate:h.gate});
 const out=await g.generate(request);
 assert.ok(out.trip.days[0].activities.some(a=>a.id.startsWith('user-fixed-')&&a.place==='PRIVATE_APPOINTMENT'&&a.start===900));
 assert.ok(out.trip.days[0].activities.some(a=>a.id==='b'));assert.ok(!out.trip.days[0].activities.some(a=>a.id==='a'));
 assert.ok(!out.model.candidates.some(c=>c.activityId==='a'));
 assert.equal(g.alternatives(request.requestId).cards.length,1);
 h.exclude('c');assert.equal(g.alternatives(request.requestId).cards.length,0);
 assert.ok(!g.read(request.requestId).model.candidates.some(c=>c.activityId==='c'));
 assert.equal(h.store.list().length,0);
});
test('cached schedule cannot be reviewed or approved after a new exclusion, even with an old route review',async t=>{
 const h=setup(t),g=createItineraryGeneration({store:h.store,clock:()=>now,researcher:async()=>result,recommendationGate:h.gate,route:async()=>({status:'provider_response',source:'Google Maps',durationMinutes:5})});
 await g.generate(request);const s=g.template(request.requestId);delete s.canApprove;let i=0;
 for(const d of s.days)for(const stop of d.stops){stop.placeId=stop.label==='PRIVATE_HOME'?'base':'p'+(++i);stop.confirmed=true}
 const review=await g.review(request.requestId,s);assert.equal(review.canApprove,true);
 h.exclude('a');
 for(const fn of [()=>g.read(request.requestId),()=>g.template(request.requestId),()=>g.approve(request.requestId,{reviewId:review.reviewId,acceptTentativeActivities:true})])assert.throws(fn,{code:'GENERATION_RECOMMENDATION_REVIEW_REQUIRED'});
 await assert.rejects(g.generate(request),{code:'GENERATION_RECOMMENDATION_REVIEW_REQUIRED'});
 assert.equal(h.store.list().length,0);
});
test('nearby gate filters before routing and again after asynchronous route estimates',async t=>{
 const h=setup(t);h.exclude('a');const calls=[];
 const out=await nearbyDiscovery({category:'activity',consent:true,origin:{kind:'point',point:{latitude:42,longitude:2}},radiusMeters:3000,routeMode:'walk'},
 {env:{},recommendationGate:h.gate,search:async()=>({places:['a','b','unknown'].map(placeId=>({placeId,name:placeId,point:{latitude:42,longitude:2}}))}),route:async x=>{calls.push(x.destinationPlaceId);if(x.destinationPlaceId==='b')h.exclude('b');return {status:'provider_response',source:'Google Maps',durationMinutes:5}}});
 assert.ok(!calls.includes('a'));assert.deepEqual(out.places.map(x=>x.placeId),['unknown']);assert.equal(out.excludedByPolicy,2);assert.equal(out.openingHoursVerified,false);
});
test('structured research removes excluded cards, schedule, verification queue and raw narrative',async t=>{
 const h=setup(t);h.exclude('a');const quote='Park a at Venue a 2027-01-02 10:00 11:00 free';
 const item={evidenceId:'e1',quote,name:'Park a',place:'Venue a',description:'تجربة',kind:'event',date,start:'10:00',end:'11:00',priceText:'free',bookingUrl:null};let calls=0;
 const out=await researchActivities({destination:'City',startDate:date,endDate:date,preferences:'family',planning:{basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200}},
 {recommendationGate:h.gate,env:{OPENAI_API_KEY:'fake',OPENAI_MODEL:'test'},fetcher:async()=>{calls++;return new Response(JSON.stringify(calls===1?{status:'completed',output:[{type:'web_search_call',status:'completed'},{type:'message',content:[{type:'output_text',text:quote,annotations:[{type:'url_citation',url:src('a'),start_index:0,end_index:quote.length}]}]}]}:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({activities:[item]})}]}]}))}});
 assert.equal(out.excludedCount,1);assert.equal(out.text,null);assert.deepEqual(out.cards,[]);assert.deepEqual(out.sources,[]);assert.deepEqual(out.verificationQueue,[]);assert.equal(out.preview.trip.days[0].activities.length,0);
});
test('HTTP blocks unstructured research and configured gate failures, without affecting existing saved trips',async t=>{
 const h=setup(t),token='test-exclusion-gate-token',server=createServer({store:h.store,token,env:{GOOGLE_MAPS_API_KEY:'fake'},planningClock:()=>now,recommendationGate:createRecommendationGate({index:h.index,resolveResearch:()=>{throw Error('registry')},resolveNearby:()=>{throw Error('registry')}}),fetcher:async()=>new Response(JSON.stringify({places:[{id:'a',displayName:{text:'Park a'},location:{latitude:42,longitude:2}}]}))});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+server.address().port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const post=(path,data)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify(data)});
  const raw=await post('/research',{});assert.equal(raw.status,409);assert.equal((await raw.json()).error,'STRUCTURED_RESEARCH_REQUIRED');
  const near=await post('/discover/nearby',{category:'activity',consent:true,origin:{kind:'locality',locality:'City'}});
  assert.equal(near.status,503);assert.equal((await near.json()).error,'RECOMMENDATION_GATE_UNAVAILABLE');
  const list=await fetch(base+'/trips',{headers});assert.equal(list.status,200);assert.deepEqual(await list.json(),[]);
 }finally{await new Promise(r=>server.close(r))}
});
