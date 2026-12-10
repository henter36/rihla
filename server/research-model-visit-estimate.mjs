// #278/#485: planning-only adapter for explicitly self-guided model proposals.
// No new scheduling engine, source witness or default duration. Not wired
// into production: activation requires end-to-end duration provenance review.
export function applyModelVisitEstimate(card,proposal){
 const calendar=card?.calendar;
 if(!calendar||card.kind!=='place'||!['unknown','range','weekly','daily'].includes(calendar.type)||calendar.visitMinutes!==null)return card;
 if(proposal?.visitMode!=='self_guided'||!Number.isInteger(proposal.minutes)||proposal.minutes<10||proposal.minutes>360)return card;
 const reason=typeof proposal.reason==='string'?proposal.reason.trim():'';
 if(!reason)return card;
 // The model's classification is a proposal, not independent evidence of
 // unrestricted access, safety, opening hours or an organizer's duration.
 // Keep every other warning and all field evidence unchanged.
 return {...card,calendar:{...calendar,visitMinutes:proposal.minutes,visitDurationBasis:'model_visit_estimate',visitEstimateReason:reason,warnings:calendar.warnings.filter(w=>w!=='VISIT_DURATION_UNCONFIRMED')}};
}
