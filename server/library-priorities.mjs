// Administrative work ranking; delivery frequency is not demand, visits,
// suitability or a source trust score. No private data or autonomous action.
const DAY=86400000;
export function prioritizeRecommendations(queue,context){
 const byId=new Map(context.contexts.map(c=>[c.id,c])),groupTotals=new Map();
 for(const q of queue.items){
  const c=byId.get(q.observation.id);if(!c)continue;
  const k=c.canonicalId??c.id;groupTotals.set(k,(groupTotals.get(k)??0)+q.deliveries);
 }
 const items=[];
 for(const q of queue.items){
  const b=q.observation,c=byId.get(b.id);if(!c)continue;
  const deliveries=groupTotals.get(c.canonicalId??c.id),reasons=[];
  let action;
  // Explicit blockers dominate frequency; never recommend adding an
  // excluded, expired-session or unlicensed record.
  if(c.excluded)action='respect_exclusion';
  else if(c.pastSession)action='historical_session_only';
  else if(c.sameSourceConflict)action='review_source_identity_conflict';
  else if(c.parentUnavailable)action='review_parent_venue';
  else if(c.pending)action='review_pending_draft';
  else if(c.sourcePermissionEnding)action='review_source_permission';
  else if(!c.indexed&&c.possibleMatchCount)action='review_possible_identity';
  else if(!c.indexed)action=q.handoffPermitted?'prepare_new_draft':'review_handoff_permission';
  else if(q.handoffPermitted&&Date.parse(q.handoffCheckedAt)>Date.parse(c.checkedAt))action='prepare_update_draft';
  else if(Date.parse(b.checkedAt)>Date.parse(c.checkedAt))action='review_handoff_permission';
  else if(Date.parse(c.expiresAt)-context.now<=3*DAY||!c.verified)action='recheck_observation';
  else if(c.possibleMatchCount)action='review_possible_identity';
  else action='no_current_action';
  const blocked=['respect_exclusion','historical_session_only','no_current_action'].includes(action);
  let score=0;
  if(!blocked){
   const base={review_source_identity_conflict:75,review_parent_venue:55,review_pending_draft:40,review_source_permission:80,review_possible_identity:55,prepare_new_draft:45,review_handoff_permission:40,prepare_update_draft:50,recheck_observation:45}[action];
   reasons.push({factor:'review_action',points:base});score+=base;
   const frequency=Math.min(20,Math.floor(5*Math.log2(1+deliveries)));
   score+=frequency;reasons.push({factor:'retained_delivery_frequency',points:frequency});
   if(c.inventoryCount<5&&!c.indexed){score+=10;reasons.push({factor:'small_local_inventory',points:10})}
   if(c.indexed&&!c.verified){score+=8;reasons.push({factor:'verification_gap',points:8})}
   if(Date.parse(c.observationExpiry)-context.now<=3*DAY){score+=5;reasons.push({factor:'observation_expiry',points:5})}
  }
  items.push({id:c.id,canonicalId:c.canonicalId,name:b.name,kind:b.kind,destination:b.destination,policyId:b.policyId,deliveries:q.deliveries,linkedIdentityDeliveries:deliveries,lastDay:q.lastDay,checkedAt:b.checkedAt,inventoryCount:c.inventoryCount,possibleMatchIds:c.possibleMatchIds,possibleMatchCount:c.possibleMatchCount,action,score,reasons,requiresHumanReview:!blocked,canStage:['prepare_new_draft','prepare_update_draft'].includes(action),canApprove:false});
 }
 items.sort((a,b)=>b.score-a.score||b.deliveries-a.deliveries||a.id.localeCompare(b.id));
 return {status:'recommendation_review_priorities',items:items.slice(0,200),total:items.length,truncated:items.length>200||queue.truncated,ledgerIdentities:queue.distinctIdentities,examined:queue.items.length,notEligibleUnderIndexPolicy:queue.items.length-items.length,aggregateOnlyDeliveries:queue.aggregateOnlyDeliveries,unrecordableDeliveries:'unknown',semantics:'work_priority_not_quality_or_demand',inventorySemantics:'current_licensed_inventory_not_destination_coverage',canPublish:false,externalVerificationPerformed:false};
}
