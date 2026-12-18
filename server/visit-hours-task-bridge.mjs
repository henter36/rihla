// #605: internal bridge from wishlistCandidate.refresh to the versioned task.
// The injected owner-scoped dispatcher owns authorization, budget, transport
// and the server run ID. This module has no default dispatcher or HTTP route.
import {visitHoursTaskDefinition,visitHoursInput,evidenceFromVisitHours} from './visit-hours-task-definition.mjs';
import {readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const array=value=>Array.isArray(value)?value:[];
function sourceUrl(value){
 if(typeof value!=='string')return null;
 try{
  const url=new URL(value);
  if(url.protocol!=='https:'||!url.hostname.includes('.')||url.username||url.password)return null;
  url.hash='';
  return url.href;
 }catch{return null}
}

// The provider envelope is distinct from the model-authored JSON. A link in
// that JSON alone does not establish that the search actually found it.
function observedSources(raw){
 const output=array(raw.output);
 const searches=output.filter(item=>item?.type==='web_search_call'&&item.status==='completed');
 if(!searches.length)throw fail('VISIT_HOURS_SEARCH_REQUIRED');
 const consulted=searches.flatMap(item=>array(item.action?.sources));
 const cited=output.filter(item=>item?.type==='message').flatMap(item=>array(item.content))
  .filter(part=>part?.type==='output_text').flatMap(part=>array(part.annotations))
  .filter(annotation=>annotation?.type==='url_citation');
 return new Set([...consulted,...cited].map(source=>sourceUrl(source?.url)).filter(Boolean));
}
function groundedFact(fact,observed){
 if(fact.citations.some(citation=>!sourceUrl(citation.url)||!citation.quote.trim()))throw fail('VISIT_HOURS_SHAPE');
 if(fact.basis!=='source_reported')return fact;
 const citations=fact.citations.filter(citation=>observed.has(sourceUrl(citation.url)));
 return citations.length?{...fact,citations}:{basis:'unknown',citations:[]};
}
function groundedResult(result,observed){
 return {...result,place:{...result.place,identity:groundedFact(result.place.identity,observed)},
  days:result.days.map(day=>({...day,kindBasis:groundedFact(day.kindBasis,observed),hours:groundedFact(day.hours,observed)}))};
}

// Scope is trusted server metadata; the model receives only visitHoursInput.
// The dispatcher must authorize the owner/trip and account for this single
// task before dispatch; its receipt is never supplied by the traveler/model.
// No retries, no provider fallback. Matching URLs prove exposure, not the
// accuracy of quotations or ticket availability; the strict reader remains.
export function createVisitHoursRefresh({dispatch,clock=Date.now}={}){
 if(typeof dispatch!=='function')throw fail('VISIT_HOURS_DISPATCH_REQUIRED');
 return async (item,dates,context)=>{
  const response=await dispatch({scope:{tripId:context.tripId,wishlistItemId:item.id,locationConsent:context.locationConsent===true},definition:visitHoursTaskDefinition(),
   input:visitHoursInput(item,dates,context.timeZone)});
  if(typeof response?.runId!=='string'||!response.runId.trim())throw fail('VISIT_HOURS_RUN_REQUIRED');
  // Reconstruct the locally trusted definition rather than trusting a
  // possibly mutated dispatch argument or accepting a different task.
  const result=readVersionedPlanTaskValue(response,visitHoursTaskDefinition());
  const grounded=groundedResult(result,observedSources(response.raw));
  return evidenceFromVisitHours(grounded,{item,dates,timeZone:context.timeZone,tripId:context.tripId,
   runId:response.runId,now:clock(),previous:context.previous});
 };
}
