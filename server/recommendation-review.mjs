// Trusted administrative orchestration only. A ledger permission must explicitly
// allow handoff; the destination independently revalidates its storage policy.
// No trip data, client observation payload, or automatic approval is accepted.
export function createRecommendationReview({ledger,index}={}){
 if(typeof ledger?.candidateForDraft!=='function'||typeof index?.stageRecommendationDraft!=='function')throw Error('RECOMMENDATION_REVIEW_CONFIG_INVALID');
 return Object.freeze({
  stage(principal,publicId){
   const raw=ledger.candidateForDraft(principal,publicId);
   return index.stageRecommendationDraft(principal,raw);
  }
 });
}
