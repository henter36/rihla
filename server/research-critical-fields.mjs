// Internal diagnostic slice of #278. Search hints are not evidence, and
// this report neither schedules activities nor certifies availability.
import {activityTags} from './research-activity-preferences.mjs';
import {candidateSourceUrls} from './research-source-inspection.mjs';

function kindHint(card){
 if(card?.kind==='event')return 'dated_event';
 const tags=activityTags(card?.name);
 if(tags.includes('food')||tags.includes('shopping'))return 'commercial_place_hint';
 if(tags.includes('nature'))return 'natural_place_hint';
 return 'place_or_unknown';
}
function criticalFields(activity,kind,preferences){
 const fields=new Set(['venue_identity','navigation_point','source_authority','current_access_restrictions']);
 if(kind==='dated_event'){
  fields.add('visit_date');fields.add('session_or_opening_window');
 }else if(kind==='natural_place_hint'){
  // A park title cannot prove public access or waive opening hours.
  fields.add('public_access_or_opening_window');fields.add('access_point');
 }else{
  fields.add('opening_or_access_window');
 }
 if(preferences?.dailyAdmissionBudget)fields.add('party_admission_cost');
 if(preferences?.requireAgeEvidence)fields.add('age_suitability');
 if(activity?.missing?.includes('SPLIT_OR_IDENTIFY_ACTIVITY'))fields.add('activity_identity');
 return [...fields];
}
function sourceState(card,activity,inspection,hosts){
 const urls=new Set(candidateSourceUrls(card,hosts));
 const pages=(inspection?.pages??[]).filter(p=>urls.has(p.url));
 const retrieved=pages.filter(p=>p.status==='retrieved');
 const matched=retrieved.some(p=>(p.activities??[]).some(a=>a.activityId===activity.id&&(a.matchedEvents?.length>0||a.textEvidence?.status==='text_evidence_found'&&a.textEvidence.matches?.length>0)));
 const skipped=(inspection?.skipped??[]).filter(p=>p.activityId===activity.id||urls.has(p.url));
 return {retrieved:retrieved.length,matched,failed:pages.filter(p=>p.status==='unavailable').length,skipped:skipped.length};
}
function reasonFor(activity,source){
 const issues=activity.issues??[];
 if(issues.includes('STRUCTURED_SESSION_CLOSURE_REVIEW'))return 'reported_closure_requires_review';
 if(issues.some(x=>x.includes('CONFLICT')||x.includes('CONTRADICTION')||x.includes('IDENTITY_REVIEW')))return 'conflicting_evidence';
 if(!source.retrieved&&(source.failed||source.skipped))return 'source_fetch_gap';
 if(!source.retrieved)return 'source_discovery_gap';
 if(!source.matched||!activity.directEvidenceCount)return 'field_extraction_gap';
 return 'field_verification_required';
}
function nextStep(reason){
 if(reason==='reported_closure_requires_review')return 'verify_current_closure_or_find_replacement';
 if(reason==='conflicting_evidence')return 'resolve_conflict_from_original_source';
 if(reason==='source_fetch_gap')return 'recover_source_read_or_find_authoritative_source';
 if(reason==='source_discovery_gap')return 'discover_authoritative_source_for_candidate';
 return 'inspect_missing_field_in_original_source';
}
function diagnostic(activity,card,inspection,input,hosts,scheduled){
 const hint=kindHint(card),source=sourceState(card,activity,inspection,hosts);
 const reason=reasonFor(activity,source);
 return {activityId:activity.id,kindHint:hint,classificationBasis:card?.kind==='event'?'candidate_kind':'lexical_hint_not_access_evidence',
  reason,nextStep:nextStep(reason),fields:criticalFields(activity,hint,input.activityPreferences),
  target:{name:activity.identity?.originalName??activity.name,place:activity.place,destination:input.destination,startDate:input.startDate,endDate:input.endDate},
  source,planningStatus:activity.status,scheduledInDraft:scheduled.has(activity.id),availabilityConfirmed:false};
}
export function criticalFieldDiagnostics(saved,inspection,result,hosts=new Set()){
 const input=saved?.input??{},cards=[...(saved?.result?.cards??[]),...(saved?.result?.supplementalCandidates??[])];
 const index=new Map(cards.map(c=>[c.id,c]));
 const scheduled=new Set((result?.preview?.trip?.days??[]).flatMap(d=>(d.activities??[]).map(a=>a.id)));
 const candidates=(result?.activities??[]).map(a=>diagnostic(a,index.get(a.id),inspection,input,hosts,scheduled));
 return {status:'diagnostic_only',providerRequests:0,sourceRequests:0,discovered:cards.length,reviewed:candidates.length,scheduledInDraft:candidates.filter(c=>c.scheduledInDraft).length,verifiedReady:null,candidates};
}

 // Prioritize evidence repair for pending candidates; a source already
 // attempted (including failure) is not silently fetched again in this run.
 export function criticalInspectionTargets(saved,inspection,diagnostics,hosts,reviewedIds=[]){
  const cards=[...(saved?.result?.cards??[]),...(saved?.result?.supplementalCandidates??[])];
  const index=new Map(cards.map(c=>[c.id,c]));
  const attempted=new Set((inspection?.pages??[]).map(p=>p.url));
  const reviewed=new Set(reviewedIds);
  const candidates=(diagnostics?.candidates??[]).filter(c=>c.planningStatus==='pending'||c.scheduledInDraft||reviewed.has(c.activityId));
  const ordered=candidates.slice().sort((a,b)=>Number(b.planningStatus==='pending')-Number(a.planningStatus==='pending'));
  const targets=new Map();
  for(const candidate of ordered){
   for(const url of candidateSourceUrls(index.get(candidate.activityId),hosts)){
    if(attempted.has(url))continue;
    const target=targets.get(url)??{url,activityIds:[]};
    target.activityIds.push(candidate.activityId);targets.set(url,target);
   }
  }
  return [...targets.values()];
 }
