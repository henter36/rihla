// #603: isolated model-result projection; no dispatch, storage, route or
// approval. Only shape-checked claims and trusted owner-bound input enter it.
import {isDeepStrictEqual} from 'node:util';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {referenceWholeTaskDefinition} from './reference-whole-task-definition.mjs';
import {runWholeReferenceTaskFixture} from './reference-whole-task-fixture.mjs';
import {readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';
import {normalizeReferenceEndpoints} from './reference-endpoint-aliases.mjs';
import {normalizeWholeReferenceEndpoints} from './reference-whole-endpoint-aliases.mjs';
import {inspectWholeJourneyConsistency,selectedWholeHotels,blockingWholePending} from './reference-whole-journey-diagnostics.mjs';
import {projectUnverifiedReferenceDraft} from './reference-draft-projection.mjs';
import {projectReferenceFact} from './reference-fact-projection.mjs';
import {restoreConditionalReferencePlan,restoreWholeConditionalReferencePlan} from './reference-draft-snapshot.mjs';
import {ingestReferencePublicPlaces} from './model-public-venue-ingest.mjs';
import {readPublicVenueObservations} from './public-source-observation-reader.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const label=value=>typeof value==='string'&&value.trim().length>0;
const issue=(code,subjectId=null,dayId=null)=>({code,dayId,subjectId});
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
 Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const duration=value=>value===null||Number.isSafeInteger(value)&&value>=0;
const fact=claim=>projectReferenceFact({basis:claim.basis});
const unknown=()=>projectReferenceFact({basis:'unknown'});
const optionalLabel=value=>label(value)?value:null;
const place=value=>({...value,identity:fact(value.identity),location:fact(value.location)});
const proposal=Object.freeze({origin:'model_suggestion',bookingStatus:'proposal_only',protectedBookingId:null});

// Only explicit model estimates are retained as estimates; no claimed
// published fare or hotel price is promoted without a trusted retrieval time.
function estimate(value,evidence){
 if(evidence.basis!=='model_estimate'||!value||!Number.isFinite(value.amount)||value.amount<0||
  !/^[A-Z]{3}$/.test(value.currency))return null;
 return {...value,fetchedAt:null};
}
function costFields(value,evidence){
 const cost=estimate(value,evidence);
 return {cost,costEvidence:cost===null?unknown():fact(evidence)};
}
function alternative(value){
 return {...value,duration:fact(value.duration),...costFields(value.cost,value.costEvidence)};
}
// Canonical contract date-time includes seconds. The model task also permits
// minute-resolution timestamps; append only the omitted zero seconds.
function timestamp(value){
 if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(value)){
  return value.slice(0,16)+':00'+value.slice(16);
 }
 return value;
}
function transport(value){
 return {...value,fromPlace:place(value.fromPlace),toPlace:place(value.toPlace),
  departAt:timestamp(value.departAt),arriveAt:timestamp(value.arriveAt),
  timing:fact(value.timing),duration:fact(value.duration),...costFields(value.cost,value.costEvidence),
  alternatives:value.alternatives.map(item=>alternative(item)),note:optionalLabel(value.note),...proposal};
}
function lodgingOption(value){
 const pricePerNight=estimate(value.pricePerNight,value.priceEvidence);
 return {...value,area:optionalLabel(value.area),address:optionalLabel(value.address),pricePerNight,
  priceEvidence:pricePerNight===null?unknown():fact(value.priceEvidence),identity:fact(value.identity),
  location:fact(value.location),sourceIds:[],...proposal};
}
function lodgingGroup(group){
 return {...group,selection:group.chosenOptionId===null?'unselected':'proposed',options:group.options.map(item=>lodgingOption(item))};
}
function dailyLeg(leg){
 return {...leg,departAt:timestamp(leg.departAt),arriveAt:timestamp(leg.arriveAt),
  cost:null,costEvidence:unknown(),alternatives:[]};
}
function projectedPlan(value,retainEvents){
 const {plan}=projectUnverifiedReferenceDraft(value,{retainEvents});
 return {legacy:plan,version2:{...plan,version:2,days:plan.days.map(day=>({...day,legs:day.legs.map(item=>dailyLeg(item))}))}};
}
function candidate(value,context,plan){
 const {journey}=value;
 return {version:2,origin:{...journey.origin,country:optionalLabel(journey.origin.country)},
  startDate:context.startDate,endDate:context.endDate,travelers:structuredClone(context.travelers),
  stops:journey.stops.map(stop=>({...stop,country:optionalLabel(stop.country)})),
  travelSegments:journey.travelSegments.map(item=>transport(item)),lodging:journey.lodging.map(item=>lodgingGroup(item)),
  dayBindings:structuredClone(journey.dayBindings),referencePlan:plan,bookingExecuted:false};
}

function transportLabels(journey,issues){
 for(const segment of journey.travelSegments){
  if(!label(segment.fromPlace.name)||!label(segment.toPlace.name)||segment.alternatives.some(a=>!duration(a.durationMinutes))){
   issues.push(issue('WHOLE_TRANSPORT_CLAIM_REVIEW',segment.id));
  }
 }
 for(const group of journey.lodging){
  if(group.options.some(option=>!label(option.name)))issues.push(issue('WHOLE_LODGING_CLAIM_REVIEW',group.id));
 }
}
function requestIssues(value,context,issues){
 const origin=value.journey.origin;
 // Text comparison is not geographic identity. A different label is a
 // review, not permission to substitute the city or a demand to the traveler.
 if(origin.city.trim()!==context.origin||context.originCountry!==null&&origin.country!==context.originCountry){
  issues.push(issue('WHOLE_ORIGIN_CONTEXT_REVIEW'));
 }
 const {visitWindow,mobility}=context.planning;
 for(const day of value.days){
  if(visitWindow.startBasis==='traveler'&&day.start<visitWindow.start||
   visitWindow.endBasis==='traveler'&&day.end>visitWindow.end){
   issues.push(issue('WHOLE_REQUEST_WINDOW_REVIEW',null,day.id));
  }
  if(mobility?.kind==='require'&&day.legs.some(leg=>leg.mode!==null&&!mobility.modes.includes(leg.mode))){
   issues.push(issue('WHOLE_REQUEST_MOBILITY_REVIEW',null,day.id));
  }
 }
}
function optionIssues(days,issues){
 for(const day of days){
  for(const option of day.preliminaryOptions){
   if(!date(option.intendedDate)||option.proposedStart!==null&&
    (!Number.isSafeInteger(option.proposedStart)||option.proposedStart<0||option.proposedStart>1440)){
    issues.push(issue('WHOLE_OPTION_CONTEXT_REVIEW',option.id,day.id));
   }
  }
 }
}
function dailyShapeIssues(plan,issues,legacyDaily,legacyCal07){
 try{(legacyDaily?restoreConditionalReferencePlan:restoreWholeConditionalReferencePlan)(plan,{legacyCal07})}
 catch{issues.push(issue('WHOLE_DAILY_PLAN_SHAPE_REVIEW'))}
 optionIssues(plan.days,issues);
}
function checkedResult(response){
 const value=readVersionedPlanTaskValue(response,referenceWholeTaskDefinition());
 if(value.result==='needs_input'){
  if(value.journey!==null||value.days.length||!label(value.question?.question))throw fail('REFERENCE_RESPONSE_INVALID');
 }else if(value.journey===null||value.question!==null||!value.days.length)throw fail('REFERENCE_RESPONSE_INVALID');
 return value;
}

function normalizeWholeClaims(raw,{linearReview,legacyDaily,legacyHotelChains,legacyCheckoutBinding,legacyIncompleteBoundaries,legacyCal07,legacyQualifiedBoundaries}){
 if(legacyDaily||linearReview)return normalizeReferenceEndpoints(raw);
 if(legacyHotelChains)return normalizeReferenceEndpoints(raw,selectedWholeHotels(raw.journey,raw.days,{legacyCal07:true}));
 return normalizeWholeReferenceEndpoints(raw,{legacyIncompleteBoundaries:legacyIncompleteBoundaries||legacyCheckoutBinding,legacyCal07,legacyQualifiedBoundaries});
}
export function projectWholeReferenceJourney({response,input,ownedAppointments,linearReview=false,legacyDaily=false,legacyHotelChains=false,legacyCheckoutBinding=false,legacyIncompleteBoundaries=false,legacyCal07=false,legacyQualifiedBoundaries=false}={}){
 const {modelInput,ownedAppointments:expected}=referenceWholeInput(input);
 if(!isDeepStrictEqual(ownedAppointments,expected))throw fail('REFERENCE_PROTECTED_CONTEXT_REQUIRED');
 const raw=checkedResult(response);
 if(raw.result==='needs_input')return {status:'needs_input',question:raw.question.question,reason:raw.question.reason};
 const historical=legacyDaily||linearReview||legacyHotelChains||legacyCheckoutBinding||legacyIncompleteBoundaries||legacyCal07;
 const {plan:value}=normalizeWholeClaims(raw,{linearReview,legacyDaily,legacyHotelChains,legacyCheckoutBinding,legacyIncompleteBoundaries,legacyCal07:historical,legacyQualifiedBoundaries});
 const {issues,pending}=inspectWholeJourneyConsistency(value,{expectedDates:modelInput,ownedAppointments,linearReview,legacyDaily,legacyHotelChains,legacyCheckoutBinding,legacyCal07:historical});
 requestIssues(value,modelInput,issues);
 transportLabels(value.journey,issues);
 const projected=projectedPlan(value,!historical);
 if(!historical)for(const day of value.days)for(const visit of day.visits){
  if(visit.kind==='event')pending.push(issue('WHOLE_DAILY_EVENT_UNVERIFIED',visit.id,day.id));
 }
 dailyShapeIssues(legacyDaily?projected.legacy:projected.version2,issues,legacyDaily,historical);
 const draft=candidate(value,modelInput,projected.version2);
 // Moving an unsupported event into options may leave a gap in adjacency.
 // Preserve the unverified candidate; never call it an acceptable v2 draft.
 if(projected.legacy.issues.length)issues.push(issue('WHOLE_DAILY_EVENT_REVIEW'));
 if(issues.length||pending.some(item=>blockingWholePending(item,value.days,{legacyDaily,legacyCal07:historical}))){
  return {status:'review_needed',candidate:draft,issues,pending};
 }
 // Nullable main transport timing and unselected lodging have a proposed
 // representation. They are still conditional, not ready to book or approve.
 return {status:'conditional_draft',journey:draft,pending};
}

// Synthetic integration only: snapshot the request before transport and
// re-read the independently held context after transport. The raw result
// must not be reused with another request just because task versions match.
export async function runProjectedWholeReferenceFixture(input,{fetcher,readOwnedAppointments,libraryIndex,publicPlaceObservations,publicSourcePages}={}){
 const captured=structuredClone(input);
 const response=await runWholeReferenceTaskFixture(captured,{fetcher,readOwnedAppointments,libraryIndex});
 const {requestId}=referenceWholeInput(captured);
 const projected=projectWholeReferenceJourney({response,input:captured,ownedAppointments:await readOwnedAppointments(requestId)});
 // Best-effort public enrichment is independent of acceptance of the plan.
 if(libraryIndex){
  const prepared=Array.isArray(publicPlaceObservations)?publicPlaceObservations:[];
  const observed=readPublicVenueObservations(publicSourcePages);
  ingestReferencePublicPlaces({response,publicPlaceObservations:[...prepared,...observed],libraryIndex});
 }
 return projected;
}
