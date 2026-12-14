// A separate synthetic acceptance session. The operator supplies the exact
// approved request template and fake model result before the host starts.
// The HTTP body contributes only a correlation UUID after exact comparison.
import {DatabaseSync} from 'node:sqlite';
import {isDeepStrictEqual as equal} from 'node:util';
import {initializeGenerationJobMetadata} from './generation-job-store.mjs';
import {createUnifiedFixtureHttp} from './unified-fixture-http.mjs';
import {matchesUnifiedFixtureShape} from './unified-saved-fixture-reader.mjs';

const fail=()=>Object.assign(new Error('FIXTURE_SCENARIO_INVALID'),{code:'FIXTURE_SCENARIO_INVALID'});
const ownerId='unified-device-fixture';
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function approvedScenario(value){
 const scenario=structuredClone(value);
 const request=scenario?.request,model=scenario?.model;
 if(!matchesUnifiedFixtureShape('UnifiedTripRequestProposed',request)||request.intent!=='plan'||
  request.tripId!==null||request.baseRevision!==null||request.draftId!==null||
  (request.timing.startDate!==null&&request.timing.endDate!==null)||
  !request.authorizationRef||request.context.protectedBookingRefs.length||
  request.context.fixedAppointmentRefs.length||request.context.selectedPlaceRefs.length||
  model?.schemaVersion!==1){throw fail()}
 return {request,model};
}
function database(){
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`PRAGMA foreign_keys=ON;
   CREATE TABLE owned_trips(id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,
    body TEXT NOT NULL,UNIQUE(owner_id,id));
   CREATE TABLE owned_attempts(owner_id TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('started','draft_ready','blocked','saved')),PRIMARY KEY(owner_id,id));`);
  initializeGenerationJobMetadata(db);
  return db;
 }catch(error){db.close();throw error}
}
export function createUnifiedDeviceSession({scope,clock=Date.now,scenario}){
 const {request,model}=approvedScenario(scenario);
 const db=database();
 // One pre-approved scenario per session. A lost response reuses the
 // same correlation ID; starting a different request requires a new session.
 let boundId=null;
 const bindApprovedRequest=input=>{
  if(!uuid.test(input.requestId)||!equal({...request,requestId:input.requestId},input)){return false}
  if(boundId!==null&&boundId!==input.requestId){return false}
  boundId=input.requestId;
  return true;
 };
 const readAuthorizedContext=id=>boundId!==null&&id===boundId?
  {request:{...structuredClone(request),requestId:id},selectedPlaces:[],protectedBookings:[],fixedAppointments:[]}:null;
 const fetcher=async()=>({ok:true,json:async()=>({status:'completed',output:[
  {type:'message',content:[{type:'output_text',text:JSON.stringify(model)}]}]})});
 try{
  const handler=createUnifiedFixtureHttp({db,ownerId,scope,clock,fetcher,readAuthorizedContext,
   readObservations:()=>[],bindApprovedRequest,referenceFixtures:true});
  return {handler,close:()=>db.close()};
 }catch(error){db.close();throw error}
}
