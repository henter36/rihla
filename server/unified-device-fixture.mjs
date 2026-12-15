// A separate synthetic acceptance session. The operator supplies the exact
// approved request template and fake model result before the host starts.
// The HTTP body contributes only a correlation UUID after exact comparison.
import {DatabaseSync} from 'node:sqlite';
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
  ![1,2].includes(model?.schemaVersion)){throw fail()}
 return {request,model};
}
export function createUnifiedFixtureDatabase(){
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
 const db=createUnifiedFixtureDatabase();
 // Resolve the complete approved snapshot independently. Only the
 // correlation ID varies; the attempt ledger handles idempotency/capacity.
 const readAuthorizedContext=id=>uuid.test(id)?
  {request:{...structuredClone(request),requestId:id},selectedPlaces:[],protectedBookings:[],fixedAppointments:[]}:null;
 const fetcher=async()=>({ok:true,json:async()=>({status:'completed',output:[
  {type:'message',content:[{type:'output_text',text:JSON.stringify(model)}]}]})});
 try{
  const handler=createUnifiedFixtureHttp({db,ownerId,scope,clock,fetcher,readAuthorizedContext,
   readObservations:()=>[],taskVersion:model.schemaVersion,referenceFixtures:true});
  // Existing connection probe and required dated-trip list. This separate
  // fixture has no dated/native trips; unified trips use their own route.
  const handle=(req,res)=>{
   if(req.method==='GET'&&['/trips','/me/trips'].includes(req.url)){
    const live=scope.authorized()===true;
    res.writeHead(live?200:401,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    const empty=req.url==='/trips'?[]:{trips:[]};
   res.end(JSON.stringify(live?empty:{error:'SESSION_NOT_LIVE'}));
    return;
   }
   return handler(req,res);
  };
  return {handler:handle,close:()=>db.close()};
 }catch(error){db.close();throw error}
}
