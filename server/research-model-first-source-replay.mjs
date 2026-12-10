// #483: consulted-source proposals for explicit V3 pilot and offline replay.
// No change to production parseResearch or approval rules.
import {researchDiagnostics,ProviderError} from './providers.mjs';
import {parseStructuredScheduleText,attachVisitProposals} from './research-model-first-calibration.mjs';
import {approvedURL,inspectSources} from './research-source-inspection.mjs';
import {attributeSourceFields} from './research-source-fields.mjs';
import {candidateBudget} from './research-model-budget.mjs';
import {research} from './validate.mjs';
import {planningInput,normalizeActivities} from './research-plan.mjs';
import {projectScheduleProposals} from './research-model-schedule-proposals.mjs';
import {minute,iso} from './research-calendar.mjs';

// Hostnames in the public pilot report are syntactic observations, not
// DNS validation or a grant to fetch them. Never retain raw rejected URLs.
function diagnosticHostname(host){
 if(typeof host!=='string'||host.length>253||host!==host.toLowerCase())return null;
 const labels=host.split('.');
 if(labels.length<2||!/^([a-z]{2,63}|xn--[a-z0-9-]+)$/.test(labels.at(-1)))return null;
 if(['local','localhost','internal','home','lan','test','invalid','example','onion'].includes(labels.at(-1)))return null;
 return labels.every(l=>l.length<=63&&/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(l))?host:null;
}
function inspectLink(raw){
 if(typeof raw!=='string'||!raw.trim())return {status:'SOURCE_URL_MISSING'};
 let u;
 try{u=new URL(raw)}catch{return {status:'SOURCE_URL_INVALID'}}
 if(u.protocol!=='https:')return {status:'SOURCE_PROTOCOL_UNSAFE'};
 if(u.username||u.password||u.port)return {status:'SOURCE_URL_UNSAFE'};
 const hostname=diagnosticHostname(u.hostname);
 if(!hostname)return {status:'SOURCE_HOST_UNSAFE'};
 return {hostname};
}
function consultedUrls(raw){
 const urls=new Set();
 for(const call of raw.output.filter(x=>x.type==='web_search_call'&&x.status==='completed')){
  for(const source of Array.isArray(call.action?.sources)?call.action.sources:[]){
   if(inspectLink(source?.url).hostname)urls.add(source.url);
  }
 }
 return urls;
}
function eligibleCard(card,index,urls,hosts){
 const link=inspectLink(card.sourceUrl);
 if(link.status)return {index,status:link.status};
 const inCompletedSearch=urls.has(card.sourceUrl);
 const diagnostic={index,hostname:link.hostname,inCompletedSearch};
 const url=approvedURL(card.sourceUrl,hosts);
 if(!url)return {...diagnostic,status:'SOURCE_HOST_NOT_APPROVED'};
 // Exact URL membership, never inferred from a hostname or title.
 if(!inCompletedSearch)return {...diagnostic,status:'SOURCE_NOT_IN_COMPLETED_SEARCH'};
 if(!card.name.trim()||!card.place.trim())return {...diagnostic,status:'IDENTITY_MISSING'};
 return {...diagnostic,status:'SOURCE_MATCHED_PENDING_READ',card:{id:'activity-'+(index+1),name:card.name,place:card.place,kind:card.kind,sources:[{url}],date:card.date,start:card.start,end:card.end,scheduleType:card.scheduleType,proposedDate:card.scheduleProposal?.date??null}};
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
 if(!card)return {index,status:row.status,...(row.hostname?{hostname:row.hostname,inCompletedSearch:row.inCompletedSearch}:{})};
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
 if(!(hosts instanceof Set)||!hosts.size)throw new TypeError('CONSULTED_SOURCE_HOSTS_REQUIRED');
 const text=raw.output.filter(x=>x.type==='message').flatMap(x=>x.content??[]).find(x=>x.type==='output_text'&&typeof x.text==='string'&&x.text.trim()).text;
 const parsed=parseStructuredScheduleText(text),urls=consultedUrls(raw),segments=[],associations=new Map();
 const rows=parsed.activities.slice(0,30).map((card,index)=>{
  const row=eligibleCard(card,index,urls,hosts);
  if(row.card){
   const id='e'+(index+1),url=row.card.sources[0].url;
   segments.push({id,url,title:'',excerpt:card.quote,sources:[{url,title:''}]});
   associations.set(id,{kind:'consulted_url',observedUrl:card.sourceUrl,url,date:row.card.date??row.card.proposedDate,start:card.start,end:card.end,scheduleType:card.scheduleType});
  }
  return {index,status:row.status,...(row.hostname?{hostname:row.hostname,inCompletedSearch:row.inCompletedSearch}:{})};
 });
 const activities=parsed.activities.map((a,i)=>{
  const {sourceUrl,visitProposal,scheduleProposal,...card}=a;
  return {...card,evidenceId:'e'+(i+1)};
 });
 // The quote is model text, not an excerpt verified against the page.
 // Let eligible proposals reach the original-page check without requiring
 // the model to repeat their identity inside that text.
 const normalized=normalizeActivities({activities},segments,input,{modelBudgetProfile,traceCandidates:true,provisionalConsultedSource:true});
 const byId=new Map(normalized.candidateTrace.filter(r=>r.disposition==='selected_for_review').map(r=>[r.candidateId,associations.get(r.evidenceId)]));
 const proposals=normalized.cards.map(c=>({...c,priceText:null,bookingUrl:null,calendar:{...c.calendar,fieldEvidence:{},...(c.kind==='place'?{visitMinutes:null}:{})}}));
 const cards=attachVisitProposals({...normalized,cards:proposals},parsed.activities).map(c=>({...c,status:'consulted_candidate',source:{url:c.source.url,title:''},sourceAssociation:byId.get(c.id)}));
 for(const trace of normalized.candidateTrace.filter(t=>t.disposition==='selected_for_review'))rows[trace.index].candidateId=trace.candidateId;
 return {version:1,status:'research_candidate',researchStrategy:'model_first',destination:input.destination,startDate:input.startDate,endDate:input.endDate,
  ...(modelBudgetProfile==='legacy'?{}:{modelBudgetProfile,allowEmpty:false}),modelFirstDefinition,cards,modelScheduleHints:projectScheduleProposals(normalized,parsed.activities,input),generatedCandidates:activities.length,candidateTrace:normalized.candidateTrace,rejected:normalized.rejected,rejections:normalized.rejections,unparsedEvidenceBlocks:[],evidenceBlockCount:0,sources:[],consultedSources:[...urls].filter(url=>approvedURL(url,hosts)).map(url=>({url,title:''})),checkedAt:new Date().toISOString(),searchCalls:d.completedSearchCalls,consultedSourceAudit:{generatedCandidates:activities.length,withSourceUrl:parsed.activities.filter(a=>a.sourceUrl.trim()).length,rows}};
}

const invalidCheckpoint=()=>new ProviderError('INVALID_DISCOVERY_CHECKPOINT','Consulted-source checkpoint is invalid');
const matchStates=['SOURCE_URL_MISSING','SOURCE_NOT_APPROVED','SOURCE_URL_INVALID','SOURCE_PROTOCOL_UNSAFE','SOURCE_URL_UNSAFE','SOURCE_HOST_UNSAFE','SOURCE_HOST_NOT_APPROVED','SOURCE_NOT_IN_COMPLETED_SEARCH','IDENTITY_MISSING','SOURCE_MATCHED_PENDING_READ'];
export function projectConsultedSourceAudit(audit){
 if(!Number.isSafeInteger(audit?.generatedCandidates)||audit.generatedCandidates<0||!Number.isSafeInteger(audit.withSourceUrl)||audit.withSourceUrl<0||audit.withSourceUrl>audit.generatedCandidates||!Array.isArray(audit.rows)||audit.rows.length!==Math.min(30,audit.generatedCandidates))throw invalidCheckpoint();
 const seen=new Set();
 const rows=audit.rows.map((row,index)=>{
  if(row.index!==index||!matchStates.includes(row.status))throw invalidCheckpoint();
  if(row.candidateId!==undefined){
   if(row.status!=='SOURCE_MATCHED_PENDING_READ'||typeof row.candidateId!=='string'||!/^activity-[1-9]\d*$/.test(row.candidateId)||seen.has(row.candidateId))throw invalidCheckpoint();
   seen.add(row.candidateId);
  }
  if(row.hostname!==undefined&&diagnosticHostname(row.hostname)!==row.hostname)throw invalidCheckpoint();
  if((row.hostname===undefined)!==(row.inCompletedSearch===undefined)||row.inCompletedSearch!==undefined&&typeof row.inCompletedSearch!=='boolean')throw invalidCheckpoint();
  return {index,status:row.status,...(row.candidateId===undefined?{}:{candidateId:row.candidateId}),...(row.hostname===undefined?{}:{hostname:row.hostname,inCompletedSearch:row.inCompletedSearch})};
 });
 return {generatedCandidates:audit.generatedCandidates,withSourceUrl:audit.withSourceUrl,rows};
}
export function validateConsultedSourceCheckpoint(checkpoint,options){
 const audit=checkpoint.consultedSourceAudit;
 if(audit===undefined){
  if(checkpoint.cards.some(c=>c.sourceAssociation!==undefined||c.status==='consulted_candidate'))throw invalidCheckpoint();
  return;
 }
 const {hosts,consultedSourceFallback}=options??{};
 if(consultedSourceFallback!==true||checkpoint.modelFirstDefinition?.version!==3||!(hosts instanceof Set)||checkpoint.sources?.length!==0||checkpoint.evidenceBlockCount!==0||!Array.isArray(checkpoint.consultedSources))throw invalidCheckpoint();
 projectConsultedSourceAudit(audit);
 if(audit.generatedCandidates!==checkpoint.generatedCandidates)throw invalidCheckpoint();
 const seen=new Set(audit.rows.filter(r=>r.candidateId!==undefined).map(r=>r.candidateId));
 const urls=new Set(checkpoint.consultedSources.map(s=>s.url));
 if(checkpoint.cards.length!==seen.size)throw invalidCheckpoint();
 for(const c of checkpoint.cards){
  const a=c.sourceAssociation;
  if(c.status!=='consulted_candidate'||!seen.has(c.id)||a?.kind!=='consulted_url'||!urls.has(a.observedUrl)||approvedURL(a.observedUrl,hosts)!==a.url||c.source?.url!==a.url||c.sources?.length!==1||c.sources[0].url!==a.url)throw invalidCheckpoint();
  if(c.source.excerpt!==undefined||c.priceText!==null||c.bookingUrl!==null||Object.keys(c.calendar?.fieldEvidence??{}).length)throw invalidCheckpoint();
 }
}
// Read only the original matched page, never a later review's different URL.
// Reuse the actual inspection and direct attribution from the full journey.
export function consultedWindowDecision(card,inspection,input,modelBudgetProfile){
 const a=card.sourceAssociation;
 if(!a)return null;
 const candidate={id:card.id,name:card.name,place:card.place,kind:card.kind,sources:[{url:a.url}],date:card.kind==='event'?a.date:null,proposedDate:a.date,start:a.start,end:a.end,scheduleType:a.scheduleType};
 if(!iso(a.date)||a.date<input.startDate||a.date>input.endDate)return {status:'DIRECT_EVIDENCE_INSUFFICIENT',date:a.date,start:a.start,end:a.end};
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
 const parsed=parseStructuredScheduleText(text),urls=consultedUrls(raw);
 const limit=candidateBudget(modelBudgetProfile).primary;
 const rows=parsed.activities.slice(0,limit).map((card,index)=>eligibleCard(card,index,urls,hosts));
 const saved={input,modelBudgetProfile,result:{cards:rows.flatMap(r=>r.card?[r.card]:[])}};
 const inspection=await inspectSources(saved,{hosts,fetchPage});
 const direct=attributeSourceFields(saved,inspection);
 return {status:'offline_consulted_source_replay',generatedCandidates:parsed.activities.length,notProcessed:Math.max(0,parsed.activities.length-limit),consultedApprovedUrls:[...urls].filter(url=>approvedURL(url,hosts)).length,sourceRequests:inspection.sourceRequests,providerRequests:0,results:rows.map(row=>classify(row,inspection,direct,input)),canApprove:false,scheduleCreated:false,availabilityConfirmed:false};
}
