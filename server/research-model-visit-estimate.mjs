// #278/#485: planning-only adapter for explicitly self-guided model proposals.
// No new scheduling engine, source witness or default duration. Not wired
// into production: activation requires end-to-end duration provenance review.
export function applyModelVisitEstimate(card,proposal){
 const calendar=card?.calendar;
 if(!calendar||card.kind!=='place'||!['unknown','range','weekly','daily'].includes(calendar.type)||calendar.visitMinutes!==null)return card;
 if(proposal?.visitMode!=='self_guided'||!Number.isInteger(proposal.minutes)||proposal.minutes<10||proposal.minutes>360)return card;
 const reason=typeof proposal.reason==='string'?proposal.reason.trim():'';
 if(!reason||reason.length>1000)return card;
 // The model's classification is a proposal, not independent evidence of
 // unrestricted access, safety, opening hours or an organizer's duration.
 // Keep every other warning and all field evidence unchanged.
 return {...card,calendar:{...calendar,visitMinutes:proposal.minutes,visitDurationBasis:'model_visit_estimate',visitEstimateReason:reason,warnings:calendar.warnings.filter(w=>w!=='VISIT_DURATION_UNCONFIRMED')}};
}

// Internal provenance only. Never convert a proposal into a source field.
export function modelVisitEstimateRecord(card){
 const c=card?.calendar;
 if(c?.visitDurationBasis!=='model_visit_estimate'||c.visitEstimateReason===undefined)return null;
 return validateModelVisitEstimateRecord({basis:'model_visit_estimate',minutes:c.visitMinutes,reason:c.visitEstimateReason});
}
export function validateModelVisitEstimateRecord(value){
 if(value?.basis!=='model_visit_estimate'||!Number.isInteger(value.minutes)||value.minutes<10||value.minutes>360||typeof value.reason!=='string'||!value.reason.trim()||value.reason.length>1000){
  throw Object.assign(new Error('MODEL_VISIT_ESTIMATE_INVALID'),{code:'MODEL_VISIT_ESTIMATE_INVALID'});
 }
 return {basis:value.basis,minutes:value.minutes,reason:value.reason.trim()};
}

// Keep optional provenance projection separate from reconciliation decisions.
export function modelVisitEstimateFields(card,enabled){
 const estimate=enabled?modelVisitEstimateRecord(card):null;
 return estimate?{planningVisitEstimate:estimate}:{};
}

// Capture the proposed estimate separately; source and calendar are untouched.
// Self-guided is a model classification, not permission to schedule a visit.
export function pendingModelVisitProposal(card,proposal){
 const projected=applyModelVisitEstimate(card,proposal);
 if(projected===card)return null;
 const c=projected.calendar;
 return {visitMode:'self_guided',minutes:c.visitMinutes,reason:c.visitEstimateReason,status:'pending_eligibility_review'};
}
