// Read-only until the owner store accepts reviewed V4. There is no second
// trip database. Never derive approval from a successful transport receipt.
import {projectUnverifiedReferenceDraft} from '../../server/reference-draft-projection.mjs';

export async function readRehearsalDraft(host){
 const {claims,context,review}=await host.result();
 const {input}=context;
 const {plan}=projectUnverifiedReferenceDraft(claims);
 const journey={...claims.journey,version:'synthetic-rehearsal',referencePlan:plan,
  startDate:input.startDate,endDate:input.endDate,travelers:input.travelers,
  windows:input.travelerScenario??{},bookingExecuted:false};
 return {status:'itinerary_draft',requestId:host.id,trip:{revision:1},canApprove:false,review,journey,bookingExecuted:false};
}
