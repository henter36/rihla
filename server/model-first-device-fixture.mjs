// Synthetic V3 journey services for the existing device acceptance host.
// No real OpenAI key, external source inspection, or live fetch.
import {discoverStructured} from './research-model-first-provider.mjs';
import {structuredDiscoveryIdentity,MODEL_FIRST_SCHEDULE_VERSION} from './research-model-first-definition.mjs';
import {researchActivities} from './research-plan.mjs';
import {reconcileEvidenceWithEligibleVisitProposals} from './research-unified.mjs';
const url='https://agenda.example.org/fixture';
const definition=structuredDiscoveryIdentity(MODEL_FIRST_SCHEDULE_VERSION);
const blocked=async()=>{throw new Error('MODEL_FIRST_FIXTURE_EXTERNAL_CALL_REJECTED')};
export const MODEL_FIRST_DEVICE_ENV=Object.freeze({RIHLA_GENERATION_ENABLED:'1',RIHLA_GENERATION_HOSTS:'agenda.example.org',OPENAI_MODEL:'synthetic-fixture-model'});
function specs(input){
 return input.planningAvailability.flatMap((d,i)=>{
  const w=d.intervals.find(x=>x.end-x.start>=60);
  if(!w)return [];
  return [{name:'Synthetic museum '+(i+1),place:'fixture-model-'+(i+1),date:d.date,start:Math.max(w.start,Math.min(660,w.end-60))}];
 });
}
function syntheticResponse(input){
 const activities=specs(input).map(s=>({name:s.name,place:s.place,kind:'place',description:'Synthetic cultural visit',quote:s.name+' — '+s.place+' — daily 09:00–17:00 — 60 minutes',date:null,start:'09:00',end:'17:00',priceText:null,bookingUrl:null,scheduleType:'daily',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:60,dateEvidence:null,hoursEvidence:'09:00–17:00',recurrenceEvidence:'daily',durationEvidence:'60 minutes',exclusionsEvidence:null,sourceUrl:url,visitProposal:null,scheduleProposal:{date:s.date,start:s.start}}));
 const text=JSON.stringify({schemaVersion:3,activities});
 const annotations=activities.map(a=>{
  const start=Array.from(text.slice(0,text.indexOf(JSON.stringify(a.quote)))).length;
  return {type:'url_citation',url,start_index:start+1,end_index:start+2};
 });
 return {status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url}]}},{type:'message',content:[{type:'output_text',text,annotations}]}]};
}
export function modelFirstDeviceServices(){
 return {
  discover:blocked,
  discoverStructured:(input,options)=>discoverStructured(input,{...options,env:{...MODEL_FIRST_DEVICE_ENV,OPENAI_API_KEY:'offline-fixture-key'},modelFirstDefinition:definition,fetcher:async(address,request)=>{
   if(address!=='https://api.openai.com/v1/responses'||request.method!=='POST')return blocked();
   return new Response(JSON.stringify(syntheticResponse(input)));
  }}),
  extract:researchActivities,
  enrich:async(input,result)=>({cards:result.cards.map(c=>({...c,sourceReview:{observations:Array.from({length:1+Math.round((Date.parse(input.endDate)-Date.parse(input.startDate))/86400000)},(_,i)=>({activityId:c.id,date:new Date(Date.parse(input.startDate)+i*86400000).toISOString().slice(0,10),state:'open',start:'09:00',end:'17:00',sources:[{url}],evidence:'synthetic fixture'}))}})),supplementalCandidates:[],errors:[{stage:'review',code:'FIXTURE_NO_SUPPLEMENT'}]}),
  inspect:async saved=>({status:'direct_source_inspection',providerRequests:0,sourceRequests:1,canApprove:false,pages:[{url,status:'retrieved',format:'html',sha256:'a'.repeat(64),retrievedAt:new Date().toISOString(),activities:saved.result.cards.map(c=>({activityId:c.id,textEvidence:{matches:[{context:c.name+'\nLocation: '+c.place+'\nHours: 09:00–17:00',excerpt:c.name,matchedName:c.name,page:null,observedTimeTokens:['09:00','17:00'],observedDateTokens:[]}]}}))}],skipped:[],summary:{},note:'Synthetic source evidence only'}),
  reconcile:reconcileEvidenceWithEligibleVisitProposals,
  supplement:blocked,
  lookupIndex:async()=>({status:'index_examined',hints:[],venues:[],sessions:[]})
 };
}
