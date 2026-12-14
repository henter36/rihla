// Offline context-to-result proof. Dependencies are trusted synthetic
// test fixtures, not a production authorization service. Reuse the existing
// reference transport; never default to global fetch or real credentials.
import {isDeepStrictEqual} from 'node:util';
import {requestReferencePlanFixture} from './providers.mjs';
import {flexiblePlanTaskDefinition} from './flexible-plan-task-definition.mjs';
import {projectFlexibleModelFixture} from './flexible-plan-task-result.mjs';
import {inspectUnifiedRequest} from './unified-trip-diagnostics.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const nonblank=x=>typeof x==='string'&&x.trim().length>0;

function resolvedText(refs,rows){
 if(!Array.isArray(rows)||refs.length!==rows.length||new Set(refs).size!==refs.length){
  throw fail('FLEXIBLE_FIXTURE_CONTEXT_MISMATCH');
 }
 const byRef=new Map(rows.map(row=>[row?.ref,row?.text]));
 return refs.map(ref=>{
  const text=byRef.get(ref);
  if(!nonblank(text)){throw fail('FLEXIBLE_FIXTURE_CONTEXT_MISMATCH')}
  return text;
 });
}
export function approvedFlexibleFixtureContext(request,readAuthorizedContext){
 const trusted=readAuthorizedContext(request.requestId);
 if(trusted==null||!isDeepStrictEqual(trusted.request,request)||!nonblank(request.authorizationRef)){
  throw fail('FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED');
 }
 const {context,timing}=request;
 const {destination,origin,returnCity,party,timingSource,preferences,messages}=context;
 const modelInput={destination,origin,returnCity,party,timingSource,preferences,messages,timing,
  selectedPlaces:resolvedText(context.selectedPlaceRefs,trusted.selectedPlaces),
  protectedBookings:resolvedText(context.protectedBookingRefs,trusted.protectedBookings),
  fixedAppointments:resolvedText(context.fixedAppointmentRefs,trusted.fixedAppointments)};
 return structuredClone(modelInput);
}
export async function runFlexiblePlanJourneyFixture({request,draftId,revision,readAuthorizedContext,fetcher,readObservations,expectedModelInput,taskVersion=1}){
 if(typeof fetcher!=='function'||fetcher===globalThis.fetch||
  typeof readAuthorizedContext!=='function'||typeof readObservations!=='function'){
  throw fail('FLEXIBLE_FIXTURE_ACCESS_REQUIRED');
 }
 // Shape validation is the caller's prerequisite, just as in the candidate
 // record store. Reject contradictory dates before any transport attempt.
 if(request?.intent!=='plan'||(request.timing.startDate!==null&&request.timing.endDate!==null)||
  inspectUnifiedRequest(request).length){throw fail('FLEXIBLE_REQUEST_REVIEW_REQUIRED')}
 const snapshot=structuredClone(request);
 const modelInput=approvedFlexibleFixtureContext(snapshot,readAuthorizedContext);
 if(expectedModelInput!==undefined&&!isDeepStrictEqual(expectedModelInput,modelInput)){
  throw fail('FLEXIBLE_FIXTURE_CONTEXT_MISMATCH');
 }
 const {instructions,format,task,strategy,version,fingerprint}=flexiblePlanTaskDefinition(taskVersion);
 const raw=await requestReferencePlanFixture(modelInput,{fetcher,
  env:{OPENAI_API_KEY:'synthetic-not-a-provider-key',RIHLA_PLAN_MODEL:'synthetic-flexible-fixture'},
  instructions,format,tripDays:snapshot.timing.durationDays});
 // Verify the same approved data and resolved planning facts again after the
 // simulated request; a changed authorization does not yield a usable result.
 if(!isDeepStrictEqual(modelInput,approvedFlexibleFixtureContext(snapshot,readAuthorizedContext))){
  throw fail('FLEXIBLE_FIXTURE_CONTEXT_MISMATCH');
 }
 const observations=readObservations(snapshot.requestId,raw);
 return projectFlexibleModelFixture({response:{identity:{task,strategy,version,fingerprint},raw},
  request:snapshot,draftId,revision,observations,taskVersion});
}
