// Dedicated, explicitly selected synthetic two-day scenario (#643).
// No external model, personal form data, or storage path is accepted.
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {partialReferenceFixtureAccess} from './reference-partial-fixture-store.mjs';
import {partialReferenceJourney} from './reference-partial-fixture-journey.mjs';
import {createReferenceFixtureHttp} from './reference-fixture-http.mjs';
import {runPartialReferencePlanFixture} from './reference-plan-task-transport.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-partial-schedule-v3.json',import.meta.url),'utf8'));
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=()=>Object.assign(new Error('REFERENCE_FIXTURE_INPUT_INVALID'),{code:'REFERENCE_FIXTURE_INPUT_INVALID'});
const {days}=sample.draft.referencePlan;
const appointment=sample.ownedAppointments[0];
const expectedDates={startDate:days[0].date,endDate:days.at(-1).date,
 days:days.map(d=>({date:d.date,zone:d.zone,start:d.start,end:d.end}))};
// Match the real dated request builder: two synthetic adults and the full pace (5).
const template={destination:'مدريد',startDate:expectedDates.startDate,endDate:expectedDates.endDate,
 travelers:{adults:2,children:0},
 planning:{basePlace:days[0].startPlace.name,zone:days[0].zone,mode:'walk',start:days[0].start,end:days[0].end},
 activityPreferences:{interests:['culture'],maxDailyActivities:5},
 fixedAppointments:[{date:appointment.date,title:appointment.title,place:appointment.place,
  start:appointment.start,duration:appointment.durationMinutes}],consent:true};
function normalizeRequest(raw){
 if(raw==null||typeof raw!=='object'||Array.isArray(raw)){throw fail()}
 const {requestId,...rest}=raw;
 if(typeof requestId!=='string'||!uuid.test(requestId)||!isDeepStrictEqual(rest,template)){throw fail()}
 return {requestId,request:JSON.stringify(template)};
}
function rawClaim(value){
 if(Array.isArray(value)){return value.map(item=>rawClaim(item))}
 if(value===null||typeof value!=='object'){return value}
 if(Object.hasOwn(value,'verification')){return {basis:value.basis,citations:[]}}
 return Object.fromEntries(Object.entries(value).filter(([key])=>!['readiness','transitionStatus'].includes(key))
  .map(([key,item])=>[key,rawClaim(item)]));
}
function rawLeg(leg){
 if(leg.status!=='unverified'){return rawClaim(leg)}
 return {id:leg.id,fromId:leg.fromId,toId:leg.toId,mode:null,departAt:null,arriveAt:null,
  durationMinutes:null,duration:{basis:'unknown',citations:[]},note:null};
}
function fakePlan(){
 return {schemaVersion:2,result:'plan',question:null,
  days:days.map(day=>({...rawClaim(day),legs:day.legs.map(l=>rawLeg(l))}))};
}
export function createPartialReferenceDeviceSession({db,scope,clock}){
 const ownerId='partial-reference-device-fixture';
 const readContext=()=>structuredClone({ownedAppointments:sample.ownedAppointments,expectedDates});
 // The fixed synthetic scenario contains a separately owned appointment at
 // revision 1; this is the appointment revision, not the draft/trip revision.
 const readDisplayAppointment=query=>query.ownerId===ownerId&&query.ref===appointment.id?
  {binding:'current',record:{...appointment,revision:1}}:{binding:'not_owned'};
 const store=partialReferenceFixtureAccess(db,{ownerId,clock,readContext,taskVersion:2,readDisplayAppointment});
 let calls=0;
 const fetcher=async()=>{calls++;return {ok:true,json:async()=>({status:'completed',output:[{type:'message',
  content:[{type:'output_text',text:JSON.stringify(fakePlan())}]}]})}};
 const generate=()=>runPartialReferencePlanFixture({...template,ownedAppointments:readContext().ownedAppointments},
  {fetcher,tripDays:2});
 const journey=partialReferenceJourney({store,normalizeRequest,makeTripId:randomUUID,generate,assertLive:scope.assertLive});
 const handler=createReferenceFixtureHttp({scope,journey,clock,readOwnedAppointments:()=>readContext().ownedAppointments,
  summaries:store.list,removals:store.removals,referenceFixtures:true,partialDrafts:true});
 return {handler,readPartial:journey.readPartial,close:()=>db.close(),generationCalls:()=>calls};
}
