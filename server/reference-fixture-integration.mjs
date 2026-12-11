// Compose existing T1 components for an already claimed offline fixture.
// No dispatch, retry, production registration or itinerary approval here.
import {normalizeReferenceEndpoints} from './reference-endpoint-aliases.mjs';
import {readReferencePlanFixtureResult} from './reference-plan-task-result.mjs';
import {inspectReferenceSchedule} from './reference-plan-schedule-diagnostics.mjs';
import {inspectReferenceProtected} from './reference-plan-protected-diagnostics.mjs';
import {referenceDateCoverage} from './reference-partial-body.mjs';
import {projectUnverifiedReferenceDraft} from './reference-draft-projection.mjs';

export function completeReferenceFixtureFromResponse({
 store,requestId,tripId,revision,expiresAt,response,ownedAppointments,expectedDates={},executionToken=null
}){
 const rawResult=readReferencePlanFixtureResult(response);
 const {plan:result}=normalizeReferenceEndpoints(rawResult);
 if(result.result==='needs_input'){return projectUnverifiedReferenceDraft(result)}
 const coverage=referenceDateCoverage(result.days,expectedDates);
 const projected=projectUnverifiedReferenceDraft(result);
 if(coverage.status==='invalid'){
  return {status:'fixture_review_needed',plan:projected.plan,diagnostics:[{code:'REFERENCE_DATE_COVERAGE_INVALID'}]};
 }
 const included=new Set(result.days.map(day=>day.date));
 const scoped=coverage.status==='partial'?ownedAppointments?.filter(a=>included.has(a.date)):ownedAppointments;
 const diagnostics=[...inspectReferenceProtected(result,scoped),...inspectReferenceSchedule(result)];
 // In the offline fixture we do not lose diagnostics on persistence. The
 // live correction/conditional policy is not decided by this helper.
 if(diagnostics.length){return {status:'fixture_review_needed',plan:projected.plan,diagnostics}}
 if(coverage.status==='partial'){
  return {status:'partial_plan',plan:projected.plan,missingDates:coverage.missingDates};
 }
 const saved=store.completeReferenceGenerationFixture(requestId,{
  tripId,revision,expiresAt,draft:{referencePlan:projected.plan},executionToken
 });
 return {status:'fixture_draft_stored',job:saved,plan:projected.plan};
}
