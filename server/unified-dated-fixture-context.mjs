// #598 isolated, public synthetic scenario. This is not a model adapter,
// authorization service for real travelers or proof of external observations.
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {datedFixtureAccess} from './unified-dated-fixture-store.mjs';

const ownerId='synthetic_owner';
const fail=()=>Object.assign(new Error('DATED_FIXTURE_SCOPE_REQUIRED'),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
const exampleUrl=new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url);

export function createDatedFixtureSession(db,{scope,clock=Date.now,referenceFixtures=false,backgroundProof=false}={}){
 if(referenceFixtures!==true||typeof scope?.authorized!=='function'){throw fail()}
 const {request,draft}=JSON.parse(readFileSync(exampleUrl,'utf8'));
 const assertLive=()=>{
  if(scope.authorized()!==true){throw fail()}
 };
 assertLive();
 // This appointment is the independent synthetic owned record, not a
 // projection of the proposed itinerary. A changed time must fail the store.
 const ownedAppointments=[{ref:'fixture-protected-appointment',id:'fixture-protected-appointment',
  date:'2026-12-23',zone:'Europe/Madrid',title:'زيارة مدريد الثانية — اصطناعية',
  place:'زيارة مدريد الثانية — اصطناعية',start:600,durationMinutes:360}];
 const identity={draftId:draft.draftId,tripId:draft.tripId,revision:1,status:'preview'};
 const context={ownerId,request,snapshot:draft,identity,ownedAppointments};
 const access=datedFixtureAccess(db,{ownerId,clock,backgroundProof,
  assertAccess:ids=>scope.authorized()===true&&ids.ownerId===ownerId&&
   ids.requestId===request.requestId&&ids.tripId===draft.tripId,
  readCheckedPreview:(owner,id)=>scope.authorized()===true&&owner===ownerId&&id===request.requestId?
   structuredClone(context):null,
  // Admit only the checked-in scenario. Even a structurally valid modified
  // preview, or an externally sourced assertion, is not our fixture evidence.
  assertEvidence:({ownerId:owner,snapshot})=>scope.authorized()===true&&owner===ownerId&&
   draft.journey.referencePlan.sources.length===0&&isDeepStrictEqual(snapshot,draft)
 });
 // Check the session before *every* operation, including unknown IDs and
 // empty lists for which the store has no existing row to authorize.
 const scoped=operation=>(...args)=>{assertLive();return operation(...args)};
 return Object.freeze({stage:scoped(access.stage),recover:scoped(access.recover),saveFirst:scoped(access.saveFirst),
  read:scoped(access.read),list:scoped(access.list)});
}
