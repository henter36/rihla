// Operator-only Madrid pilot replay. No provider transport, no file upload
// endpoint, no real account or itinerary generation. Inputs must come from
// trusted local operator artifacts (the evidence file is not self-verifying).
import {randomUUID} from 'node:crypto';
import {normalizeGeneration} from './itinerary-planner.mjs';
import {generationJobAccess} from './generation-job-store.mjs';
import {referenceFixtureApprovalAccess} from './reference-fixture-approval.mjs';
import {replayReferencePilot} from './reference-pilot-replay.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const invalid=()=>fail('REFERENCE_FIXTURE_INPUT_INVALID');
export function referenceReplayJourney(db,{ownerId,clock,reportText,evidenceText,expectedRunId='MAD22-REFERENCE-01-SOL'}){
 if(typeof reportText!=='string'||typeof evidenceText!=='string'){throw invalid()}
 const replay=replayReferencePilot(reportText,{evidenceText,now:new Date(clock()).toISOString()});
 const [day]=replay.plan.days;
 // This acceptance case is public Madrid, two adults, no fixed appointments.
 // Refuse to substitute a different plan or pretend incomplete evidence passed.
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(expectedRunId)||replay.runId!==expectedRunId||replay.diagnosticsAfter.length||
  day.city!=='مدريد'||day.visits.length!==3||day.legs.length!==4||
  day.preliminaryOptions.length||!replay.plan.sources.length||
  day.visits.some(v=>v.kind==='protected')||day.legs.some(l=>l.mode!=='walk')||
  day.startPlace.name!==day.endPlace.name){throw invalid()}
 const store=generationJobAccess(db,ownerId,{clock,referenceFixtures:true});
 const approval=referenceFixtureApprovalAccess(db,{ownerId,clock,referenceFixtures:true});
 function recover(requestId){
  const job=store.readGenerationJob(requestId);
  if(!job)return null;
  if(job.status==='saved'){
   const record=job.savedTripId?approval.get(job.savedTripId):null;
   return record?{status:'saved',requestId,savedTripId:record.trip.id,revision:record.trip.revision}:{status:'unavailable',requestId};
  }
  if(job.status==='draft_ready'){
   const stored=store.readReferenceGenerationFixture(requestId);
   if(stored)return {status:'draft_ready',requestId,draftTripId:stored.snapshot.trip.id,
    draftRevision:stored.snapshot.trip.revision,expiresAt:new Date(job.expiresAt).toISOString(),
    referencePlan:stored.snapshot.referencePlan};
  }
  return {status:'unknown_outcome',requestId};
 }
 function start(raw){
  let input;
  try{input=normalizeGeneration(raw,{now:clock()})}catch{throw invalid()}
  const [requested]=input.days;
  if(input.days.length!==1||raw.destination!==day.city||requested.date!==day.date||
   requested.zone!==day.zone||requested.start!==day.start||requested.end!==day.end||
   requested.startPlace!==day.startPlace.name||requested.mode!=='walk'||requested.activities.length||
   (raw.travelers!==undefined&&(raw.travelers.adults!==2||raw.travelers.children!==0))||
   (input.preferences?.maxDailyActivities??3)<3){throw invalid()}
  const {requestId}=input,artifacts={reportText,evidenceText};
  const claim=store.claimObservedReferenceFixture(requestId,artifacts);
  if(claim.created){
   store.completeObservedReferenceFixture(requestId,{...artifacts,tripId:randomUUID(),revision:1});
  }
  return recover(requestId);
 }
 function approve(requestId,tripId,body){
  const stored=store.readReferenceGenerationFixture(requestId);
  if(!stored||stored.snapshot.trip.id!==tripId||stored.snapshot.trip.revision!==body?.baseRevision){
   throw fail('REFERENCE_APPROVAL_STALE');
  }
  return approval.approve(requestId,{approval:body,expectedFingerprint:stored.snapshotFingerprint,ownedAppointments:[]});
 }
 return Object.freeze({start,recover,approve,get:id=>approval.get(id)?.trip??null});
}
