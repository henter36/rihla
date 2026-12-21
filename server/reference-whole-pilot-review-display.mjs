// Local acceptance host only. Share the validator with contract tests; no dependency on tests.
import {validateAgainst} from './local-contract-schema.mjs';

function consistent(day){
 const retained=day.legs.filter(leg=>leg.retained).length;
 return day.claimed===day.legs.length&&day.excluded===day.claimed-retained&&
  day.projected===retained+day.unmatchedProjected&&
  day.legs.every((leg,index)=>leg.claimIndex===index);
}
export function reviewDisplay(view){
 // Never forward the full internal object (identity, pins and request fingerprint).
 const {kind,requestId,recordedTransport,recordedModel,reportedModel,recordedSearchObserved,
  providerExecutionVerified,independentReview,recordedResult,currentResult,resultMatches,
  projectionMatches,metricsMatch,issues,pending,dailyLegAudit,eligibleForSave,bookingExecuted,providerCalls}=view;
 const structured=validateAgainst('ReferenceWholeJourneyV2Proposed',view.candidate).length===0;
 const result={kind,requestId,recordedTransport,recordedModel,reportedModel,recordedSearchObserved,
  providerExecutionVerified,independentReview,recordedResult,currentResult,resultMatches,
  projectionMatches,metricsMatch,issues,pending,dailyLegAudit,eligibleForSave,bookingExecuted,providerCalls,
  candidateDisplay:structured?'structured':'diagnostics_only',candidate:structured?view.candidate:null};
 if(validateAgainst('WholePilotReviewDisplayProposed',result).length||!dailyLegAudit.every(day=>consistent(day))){
  throw new Error('INVALID_REVIEW_DISPLAY');
 }
 return result;
}
