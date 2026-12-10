// Internal service composition for offline end-to-end calibration. Not exposed
// through the generation HTTP API or environment flags. Existing journey owns
// budgeting, review, inspection and recovery; no parallel orchestration.
import {discoverStructured} from './research-model-first-provider.mjs';
import {reconcileEvidenceWithEligibleVisitProposals} from './research-unified.mjs';
export function modelFirstVisitServices(services){
 return {...services,discoverStructured:(input,options)=>discoverStructured(input,{...options,includeVisitProposals:true}),reconcile:reconcileEvidenceWithEligibleVisitProposals};
}
