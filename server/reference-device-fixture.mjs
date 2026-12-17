// Explicit, synthetic-only device smoke scenario. This does not implement
// model planning: it serves a deterministic fake model response through T1.
// No real account, provider, file path, environment credential or private
// lodging is accepted. The actual Madrid replay is a separate operator test.
import {DatabaseSync} from 'node:sqlite';
import {initializeGenerationJobMetadata} from './generation-job-store.mjs';
import {normalizeGeneration} from './itinerary-planner.mjs';
import {localInstant} from './research-transport.mjs';
import {referenceFixtureJourneyAccess} from './reference-fixture-journey.mjs';
import {referenceFixtureSummaries} from './reference-journey-envelopes.mjs';
import {createReferenceFixtureHttp} from './reference-fixture-http.mjs';
import {referenceReplayJourney} from './reference-device-replay.mjs';
import {createPartialReferenceDeviceSession} from './reference-partial-device-fixture.mjs';

const ownerId='reference-device-fixture';
const fail=code=>Object.assign(new Error(code),{code});
const invalid=()=>fail('REFERENCE_FIXTURE_INPUT_INVALID');
const city='مدريد التجريبية';
const base='fixture-base';

function normalizeDeviceRequest(raw,now){
 let input;
 try{input=normalizeGeneration(raw,{now})}catch{throw invalid()}
 const [day]=input.days;
 // Deliberately limited acceptance scenario, not a product restriction.
 if(input.days.length!==1||raw.destination!==city||day.zone!=='Europe/Madrid'||
  day.startPlace!==base||day.start!==540||![1140,1200].includes(day.end)||
  (input.preferences?.maxDailyActivities??3)<3||day.activities.length>1){throw invalid()}
 const appointments=day.activities.map(a=>({id:a.id,date:day.date,zone:day.zone,title:a.title,
  place:a.place,start:a.start,durationMinutes:a.duration}));
 if(appointments.some(a=>a.title!=='موعد اختبار ثابت'||a.place!=='fixture-fixed'||
  a.start!==840||a.durationMinutes!==30)){throw invalid()}
 const request=JSON.stringify({discovery:input.discoveryInput,metadata:input.metadata});
 return {request:{requestId:input.requestId,request,consent:true,destination:city,
  startDate:day.date,endDate:day.date,mode:day.mode},appointments};
}
const fact={basis:'model_estimate',citations:[]};
const unknown={basis:'unknown',citations:[]};
const place=name=>({name,address:null,identity:unknown,location:unknown});
function visit(id,title,name,start,appointment=null){
 return {id,title,place:place(name),kind:appointment?'protected':'place',
  protectedActivityId:appointment?.id??null,start,durationMinutes:30,duration:fact,dateEvidence:unknown,
  hours:unknown,openingStart:null,openingEnd:null,summary:null,price:null,priceEvidence:unknown,
  availability:'unknown',availabilityEvidence:unknown,note:null};
}
// The reference representation accepts whole-minute instants without fractions.
const fixtureInstant=(date,minute,zone)=>localInstant(date,minute,zone).replace('.000Z','Z');
function syntheticDay(input){
 const date=input.startDate,zone='Europe/Madrid',appointment=input.ownedAppointments[0];
 const end=JSON.parse(input.request).discovery.planning.end;
 const visits=[visit('v1','حديقة اختبار اصطناعية','fixture-park',600),
  visit('v2','متحف اختبار اصطناعي','fixture-museum',720),
  visit('v3',appointment?.title??'سوق اختبار اصطناعي',appointment?.place??'fixture-market',840,appointment)];
 const anchors=[{id:'d1:start',finish:540},...visits.map(v=>({id:v.id,finish:v.start+v.durationMinutes})),
  {id:'d1:end'}];
 const legs=anchors.slice(0,-1).map((from,i)=>({id:'l'+(i+1),fromId:from.id,toId:anchors[i+1].id,
  mode:input.mode,departAt:fixtureInstant(date,from.finish,zone),arriveAt:fixtureInstant(date,from.finish+15,zone),
  durationMinutes:15,duration:fact,note:null}));
 return {id:'d1',date,zone,city,start:540,end,startPlace:place(base),endPlace:place(base),
  visits,legs,preliminaryOptions:[],freeTimeNote:'بيانات اختبار اصطناعية وليست برنامج سفر حقيقيًا'};
}
async function fixtureResponse(_url,options){
 const input=JSON.parse(JSON.parse(options.body).input);
 const raw={schemaVersion:1,result:'plan',days:[syntheticDay(input)],question:null};
 return {ok:true,json:async()=>({status:'completed',output:[{type:'message',
  content:[{type:'output_text',text:JSON.stringify(raw)}]}]})};
}
function fixtureDatabase(){
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`PRAGMA foreign_keys=ON;
   CREATE TABLE owned_trips(id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,
    body TEXT NOT NULL,UNIQUE(owner_id,id));
   CREATE TABLE owned_attempts(owner_id TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('started','draft_ready','blocked','saved')),PRIMARY KEY(owner_id,id));`);
  initializeGenerationJobMetadata(db);
  return db;
 }catch(e){db.close();throw e}
}
export function createReferenceDeviceSession({scope,clock=Date.now,replay,partial=false}){
 const db=fixtureDatabase(),contexts=new Map();
 try{
  if(partial===true){
   if(replay!==undefined){throw invalid()}
   return createPartialReferenceDeviceSession({db,scope,clock});
  }
  if(replay!==undefined){
   const journey=referenceReplayJourney(db,{ownerId,clock,reportText:replay.reportText,evidenceText:replay.evidenceText,expectedRunId:replay.expectedRunId});
   const handler=createReferenceFixtureHttp({scope,journey,clock,readOwnedAppointments:()=>[],
    summaries:()=>referenceFixtureSummaries(db,{ownerId,now:clock(),referenceFixtures:true}),referenceFixtures:true});
   return {handler,close:()=>db.close()};
  }
  const readOwnedAppointments=id=>contexts.get(id)?.appointments??[];
  const journey=referenceFixtureJourneyAccess(db,{ownerId,clock,referenceFixtures:true,readOwnedAppointments,
   env:{OPENAI_API_KEY:'synthetic-not-a-provider-key',RIHLA_PLAN_MODEL:'synthetic-reference-fixture'},fetcher:fixtureResponse});
  const start=raw=>{
   const input=normalizeDeviceRequest(raw,clock()),id=input.request.requestId;
   const old=contexts.get(id);
   if(old&&JSON.stringify(old)!==JSON.stringify(input)){throw fail('GENERATION_REQUEST_ID_REUSED')}
   // Same capacity as the existing attempt ledger; never replace an id's context.
   if(!old&&contexts.size>=10000){throw fail('GENERATION_LEDGER_CAPACITY')}
   contexts.set(id,input);
   return journey.start(input.request);
  };
  const handler=createReferenceFixtureHttp({scope,journey:{...journey,start},clock,readOwnedAppointments,
   summaries:()=>referenceFixtureSummaries(db,{ownerId,now:clock(),referenceFixtures:true}),referenceFixtures:true});
  return {handler,close(){contexts.clear();db.close()}};
 }catch(e){db.close();throw e}
}
