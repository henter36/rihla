// Compose existing T1 components for an already claimed offline fixture.
// No dispatch, retry, production registration or itinerary approval here.
import {readReferencePlanFixtureResult} from './reference-plan-task-result.mjs';
import {inspectReferenceSchedule} from './reference-plan-schedule-diagnostics.mjs';
import {inspectReferenceProtected} from './reference-plan-protected-diagnostics.mjs';
import {projectUnverifiedReferenceDraft} from './reference-draft-projection.mjs';

export function completeReferenceFixtureFromResponse({
 store,requestId,tripId,revision,expiresAt,response,ownedAppointments,executionToken=null
}){
 const result=readReferencePlanFixtureResult(response);
 if(result.result==='needs_input'){return projectUnverifiedReferenceDraft(result)}
 const diagnostics=[...inspectReferenceProtected(result,ownedAppointments),...inspectReferenceSchedule(result)];
 const projected=projectUnverifiedReferenceDraft(result);
 // In the offline fixture we do not lose diagnostics on persistence. The
 // live correction/conditional policy is not decided by this helper.
 if(diagnostics.length){return {status:'fixture_review_needed',plan:projected.plan,diagnostics}}
 const saved=store.completeReferenceGenerationFixture(requestId,{
  tripId,revision,expiresAt,draft:{referencePlan:projected.plan},executionToken
 });
 return {status:'fixture_draft_stored',job:saved,plan:projected.plan};
}
