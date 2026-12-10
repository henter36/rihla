// #483: offline candidate-source experiment; not a discovery checkpoint,
// not a fallback for production parseResearch, and never an approval.
import {researchDiagnostics,ProviderError} from './providers.mjs';
import {parseStructuredScheduleText,attachVisitProposals} from './research-model-first-calibration.mjs';
import {approvedURL,inspectSources} from './research-source-inspection.mjs';
import {attributeSourceFields} from './research-source-fields.mjs';
import {candidateBudget} from './research-model-budget.mjs';
import {research} from './validate.mjs';
import {planningInput,normalizeActivities} from './research-plan.mjs';
import {projectScheduleProposals} from './research-model-schedule-proposals.mjs';
import {minute} from './research-calendar.mjs';

function consultedUrls(raw,hosts){
 const urls=new Set();
 for(const call of raw.output.filter(x=>x.type==='web_search_call'&&x.status==='completed')){
  for(const source of Array.isArray(call.action?.sources)?call.action.sources:[]){
   if(typeof source?.url==='string'&&approvedURL(source.url,hosts))urls.add(source.url);
  }
 }
 return urls;
}
function eligibleCard(card,index,urls,hosts){
 const url=typeof card.sourceUrl==='string'?approvedURL(card.sourceUrl,hosts):null;
 if(!url)return {index,status:'SOURCE_NOT_APPROVED'};
 // Exact URL membership, never an inferred match from a hostname, title,
 // model quote or another activity's source. Read the approved URL only.
 if(!urls.has(card.sourceUrl))return {index,status:'SOURCE_NOT_IN_COMPLETED_SEARCH'};
 if(!card.name.trim()||!card.place.trim())return {index,status:'IDENTITY_MISSING'};
 return {index,status:'SOURCE_MATCHED_PENDING_READ',card:{id:'activity-'+(index+1),name:card.name,place:card.place,kind:card.kind,sources:[{url}],date:card.date,start:card.start,end:card.end,scheduleType:card.scheduleType,proposedDate:card.scheduleProposal?.date??null}};
}
function structuredWindow(page,card){
 const activity=page.activities?.find(a=>a.activityId===card.id);
 const events=activity?.matchedEvents??[];
 if(events.length!==1)return false;
 const e=events[0];
 return e.eventStatus==='EventScheduled'&&e.usableFixedWindow===true&&e.localStart?.date===card.date&&e.localEnd?.date===card.date&&e.localStart?.time===card.start&&e.localEnd?.time===card.end;
}
function textWindow(observation,card,input){
 const fields=observation?.fields?.filter(f=>f.sourcePeriodYear===null)??[];
 const date=card.date??card.proposedDate;
 if(!date||date<input.startDate||date>input.endDate||observation?.excludedDates?.includes(date)||observation?.conflictingFields?.length)return false;
 const venues=fields.filter(f=>f.field==='venue'),dates=fields.filter(f=>f.field==='specificDate'),hours=fields.filter(f=>f.field==='openingHours');
 const lo=minute(card.start),hi=minute(card.end);
 return lo!==null&&hi!==null&&hi>lo&&venues.length>0&&venues.every(f=>f.value===card.place)&&dates.length>0&&dates.every(f=>f.value===date)&&hours.length>0&&hours.every(f=>f.value.start===card.start&&f.value.end===card.end);
}
function classify(row,inspection,direct,input){
 const {card,index}=row;
 if(!card)return {index,status:row.status};
 const page=inspection.pages.find(p=>p.url===card.sources[0].url);
 if(page?.status!=='retrieved')return {index,status:'SOURCE_NOT_RETRIEVED'};
 const obs=direct.activities.find(a=>a.activityId===card.id);
 // An observed closure or contradictory text must not be overridden by a
 // matching JSON-LD event. The existing full review is still required.
 if(obs?.excludedDates?.includes(card.date??card.proposedDate)||obs?.conflictingFields?.length)return {index,status:'DIRECT_EVIDENCE_CONFLICT'};
 const supported=card.kind==='event'&&card.scheduleType==='fixed'?structuredWindow(page,card):card.kind==='place'&&textWindow(obs,card,input);
 return {index,status:supported?'SOURCE_WINDOW_SUPPORTED':'DIRECT_EVIDENCE_INSUFFICIENT'};
}
// This is only a proposal projection. The model quote may help normalize
// a candidate but is never stored as a citation or direct page observation.
export function projectConsultedSourceCheckpoint(raw,input,{hosts,modelBudgetProfile,modelFirstDefinition}){
 const d=researchDiagnostics(raw);
 if(d.status!=='completed'||!d.completedSearchCalls||d.textParts!==1||d.citations!==0||d.refused||d.reason!==null)return null;
 const text=raw.output.filter(x=>x.type==='message').flatMap(x=>x.content??[]).find(x=>x.type==='output_text'&&typeof x.text==='string'&&x.text.trim()).text;
 const parsed=parseStructuredScheduleText(text),urls=consultedUrls(raw,hosts),segments=[],associations=new Map();
 const rows=parsed.activities.slice(0,30).map((card,index)=>{
  const row=eligibleCard(card,index,urls,hosts);
  if(row.card){
   const id='e'+(index+1),url=row.card.sources[0].url;
   segments.push({id,url,title:'',excerpt:card.quote,sources:[{url,title:''}]});
   associations.set(id,{kind:'consulted_url',observedUrl:card.sourceUrl,url,date:row.card.date??row.card.proposedDate,start:card.start,end:card.end,scheduleType:card.scheduleType});
  }
  return {index,status:row.status};
 });
 const activities=parsed.activities.map((a,i)=>{
  const {sourceUrl,visitProposal,scheduleProposal,...card}=a;
  return {...card,evidenceId:'e'+(i+1)};
 });
 const normalized=normalizeActivities({activities},segments,input,{modelBudgetProfile,traceCandidates:true});
 const byId=new Map(normalized.candidateTrace.filter(r=>r.disposition==='selected_for_review').map(r=>[r.candidateId,associations.get(r.evidenceId)]));
 const cards=attachVisitProposals(normalized,parsed.activities).map(c=>({...c,status:'consulted_candidate',source:{url:c.source.url,title:''},sourceAssociation:byId.get(c.id)}));
 return {version:1,status:'research_candidate',researchStrategy:'model_first',destination:input.destination,startDate:input.startDate,endDate:input.endDate,
  ...(modelBudgetProfile==='legacy'?{}:{modelBudgetProfile,allowEmpty:false}),modelFirstDefinition,cards,modelScheduleHints:projectScheduleProposals(normalized,parsed.activities,input),generatedCandidates:activities.length,candidateTrace:normalized.candidateTrace,rejected:normalized.rejected,rejections:normalized.rejections,unparsedEvidenceBlocks:[],evidenceBlockCount:0,sources:[],consultedSources:[...urls].map(url=>({url,title:''})),checkedAt:new Date().toISOString(),searchCalls:d.completedSearchCalls,consultedSourceAudit:{generatedCandidates:activities.length,withSourceUrl:parsed.activities.filter(a=>a.sourceUrl.trim()).length,rows}};
}

// Read only the original matched page, never a later review's different URL.
// Reuse the actual inspection and direct attribution from the full journey.
export function consultedWindowDecision(card,inspection,input,modelBudgetProfile){
 const a=card.sourceAssociation;
 if(!a)return null;
 const candidate={id:card.id,name:card.name,place:card.place,kind:card.kind,sources:[{url:a.url}],date:card.kind==='event'?a.date:null,proposedDate:a.date,start:a.start,end:a.end,scheduleType:a.scheduleType};
 const saved={input,modelBudgetProfile,result:{cards:[candidate]}};
 const direct=attributeSourceFields(saved,inspection);
 const result=classify({card:candidate,index:0},inspection,direct,input);
 return {status:result.status,date:a.date,start:a.start,end:a.end};
}
export async function replayConsultedSourceCandidates(raw,body,{hosts,fetchPage,modelBudgetProfile='legacy'}={}){
 if(!(hosts instanceof Set)||!hosts.size||typeof fetchPage!=='function')throw new TypeError('OFFLINE_REPLAY_READER_REQUIRED');
 const d=researchDiagnostics(raw);
 // Only examine the precise failure seen in MAD22-02. Do not recover
 // incomplete responses, incomplete search, refusal or filtered output.
 if(d.status!=='completed'||!d.completedSearchCalls||d.textParts!==1||d.citations!==0||d.refused||d.reason==='content_filter')throw new ProviderError('UNSOURCED_RESULT','Offline replay requires completed uncited structured search');
 const input={...research(body),planning:planningInput(body.planning)};
 if(!input.planning)throw new TypeError('OFFLINE_REPLAY_PLANNING_REQUIRED');
 const text=raw.output.filter(x=>x.type==='message').flatMap(x=>x.content??[]).find(x=>x.type==='output_text'&&typeof x.text==='string'&&x.text.trim()).text;
 const parsed=parseStructuredScheduleText(text),urls=consultedUrls(raw,hosts);
 const limit=candidateBudget(modelBudgetProfile).primary;
 const rows=parsed.activities.slice(0,limit).map((card,index)=>eligibleCard(card,index,urls,hosts));
 const saved={input,modelBudgetProfile,result:{cards:rows.flatMap(r=>r.card?[r.card]:[])}};
 const inspection=await inspectSources(saved,{hosts,fetchPage});
 const direct=attributeSourceFields(saved,inspection);
 return {status:'offline_consulted_source_replay',generatedCandidates:parsed.activities.length,notProcessed:Math.max(0,parsed.activities.length-limit),consultedApprovedUrls:urls.size,sourceRequests:inspection.sourceRequests,providerRequests:0,results:rows.map(row=>classify(row,inspection,direct,input)),canApprove:false,scheduleCreated:false,availabilityConfirmed:false};
}
