import test from 'node:test';
import assert from 'node:assert/strict';
import {modelFirstVisitServices} from '../server/research-model-first-visit-services.mjs';
import {runJourney,newJourneyState} from '../server/research-journey.mjs';
import {researchActivities} from '../server/research-plan.mjs';
import {sourceRegistryTemplate} from '../server/research-source-coverage.mjs';
import {assembleItinerary,normalizeGeneration} from '../server/itinerary-planner.mjs';
import {generationDraftSnapshot,restoreGenerationDraftSnapshot} from '../server/generation-draft-snapshot.mjs';
const date='2027-01-02',url='https://example.org/visit',quote='Museum — Venue A — daily 09:00–17:00';
const input={destination:'Girona',startDate:date,endDate:date,preferences:'family',planning:{basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200}};
function response(){
 const activity={name:'Museum',place:'Venue A',kind:'place',description:'Collection',quote,date:null,start:'09:00',end:'17:00',priceText:null,bookingUrl:null,scheduleType:'daily',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:null,dateEvidence:null,hoursEvidence:'09:00–17:00',recurrenceEvidence:'daily',durationEvidence:null,exclusionsEvidence:null,sourceUrl:url,visitProposal:{visitMode:'self_guided',minutes:75,reason:'Family-paced collection visit'}};
 const text=JSON.stringify({schemaVersion:2,activities:[activity]}),start=Array.from(text.slice(0,text.indexOf(JSON.stringify(quote)))).length;
 return {status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url}]}},{type:'message',content:[{type:'output_text',text,annotations:[{type:'url_citation',url,start_index:start+1,end_index:start+2}]}]}]};
}
test('V2 request flows through actual journey, attributed eligibility and durable draft without another discovery',async()=>{
 const registry=sourceRegistryTemplate(input.destination);registry.languages=['en'];
 Object.assign(registry.categories.find(c=>c.category==='organizers'),{access:'public_review_allowed',basis:'fixture',sources:[{id:'museum',name:'Museum',host:'example.org',pathPrefix:'/visit',language:'en',activityTypes:[],basis:'fixture'}]});
 const state=newJourneyState(input,['example.org'],Date.now(),undefined,'legacy','model_first');state.sourceRegistry=registry;
 const requests=[];
 const services=modelFirstVisitServices({
  validate:x=>x,discover:async()=>{throw new Error('unexpected legacy discovery')},extract:researchActivities,
  enrich:async(b,r)=>({cards:r.cards.map(c=>({...c,sourceReview:{observations:[{activityId:c.id,date,state:'open',start:'09:00',end:'17:00',sources:[{url}],evidence:'fixture'}]}})),supplementalCandidates:[],errors:[{stage:'review',code:'FIXTURE_NO_SUPPLEMENT'}]}),
  inspect:async()=>({status:'direct_source_inspection',providerRequests:0,canApprove:false,sourceRequests:1,skipped:[],pages:[{url,status:'retrieved',format:'html',sha256:'a'.repeat(64),retrievedAt:'2026-12-10T00:00:00Z',activities:[{activityId:'activity-1',textEvidence:{matches:[{context:'Museum\nLocation: Venue A\nHours: 09:00–17:00\nVisit type: self-guided visit',excerpt:'Museum',matchedName:'Museum',page:null}]}}]}]}),
  supplement:async()=>{throw new Error('unexpected supplement')}
 });
 const result=await runJourney(state,{services,env:{OPENAI_API_KEY:'fixture',OPENAI_MODEL:'gpt-5-mini'},fetcher:async(address,request)=>{
  assert.equal(address,'https://api.openai.com/v1/responses');requests.push(JSON.parse(request.body));return new Response(JSON.stringify(response()));
 },save:()=>{}});
 assert.equal(requests.length,1);assert.equal(requests[0].text.format.name,'rihla_model_first_visit_v2');
 assert.equal(state.stages['provider:discovery'].value.cards[0].calendar.visitMinutes,null);
 assert.equal(result.activities[0].planningVisitEstimate.minutes,75);
 const normalized=normalizeGeneration({requestId:'11111111-1111-4111-8111-111111111111',destination:input.destination,startDate:date,endDate:date,planning:input.planning,consent:true},{now:Date.parse('2026-12-01')});
 const preview=assembleItinerary(normalized,result);
 assert.equal(preview.trip.days[0].activities[0].duration,75);
 const snapshot=generationDraftSnapshot({preview,records:result.activities,preferences:normalized.preferences,fixedCandidateIds:[],alternatives:[],approved:false});
 assert.equal(restoreGenerationDraftSnapshot(snapshot).snapshot.records[0].planningVisitEstimate.minutes,75);
 assert.equal(preview.canApprove,false);
});
