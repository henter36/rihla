import {candidateBudget,reviewOperationBudget} from './research-model-budget.mjs';
import {createHash} from 'node:crypto';
import { discover } from './providers.mjs';
import { evidenceSegments, normalizeActivities, buildPreview, planningInput, verificationQueue } from './research-plan.mjs';
import { extractLocal } from './research-local.mjs';
import { iso, minute } from './research-calendar.mjs';
import { research, assert } from './validate.mjs';
const clean=s=>typeof s==='string'?s.trim().replace(/\s+/g,' '):'';
const key=c=>clean(c.name).normalize('NFKC').toLowerCase()+'|'+clean(c.place).normalize('NFKC').toLowerCase();
const safeCode=e=>typeof e?.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'REVIEW_FAILED';

// Fresh cited web-search observations are not proof of organizer authority.
function reviewIdentity(cards,input){
 return createHash('sha256').update(JSON.stringify({destination:input.destination,startDate:input.startDate,endDate:input.endDate,cards:cards.map(c=>({id:c.id,name:c.name,place:c.place}))})).digest('hex');
}
const invalidCheckpoint=()=>Object.assign(Error('INVALID_REVIEW_CHECKPOINT'),{code:'INVALID_REVIEW_CHECKPOINT'});
function readReviewCheckpoint(report,cards,input){
 if(report.identity!==reviewIdentity(cards,input)||!Array.isArray(report.findings)||!Array.isArray(report.rejected)){throw invalidCheckpoint()}
 return {findings:structuredClone(report.findings),rejected:structuredClone(report.rejected)};
}
export function projectReviewCheckpoint(report,cards,body){
 const input=research(body),{findings,rejected}=parseReview(report,cards,input);
 // Exact cited observations are retained for downstream conflict and source
 // checks; never retain the provider response, citationParts or raw usage.
 const safeSource=s=>{try{const u=new URL(s?.url);return u.protocol==='https:'&&!u.username&&!u.password}catch{return false}};
 const sources=items=>Array.isArray(items)?items.filter(safeSource).map(s=>({url:s.url,title:typeof s.title==='string'?s.title.slice(0,300):''})):[];

 return {version:1,status:'review_checkpoint',identity:reviewIdentity(cards,input),findings,rejected,sources:sources(report.sources),consultedSources:sources(report.consultedSources),
  checkedAt:typeof report.checkedAt==='string'&&Number.isFinite(Date.parse(report.checkedAt))?report.checkedAt:null,
  searchCalls:Number.isSafeInteger(report.searchCalls)&&report.searchCalls>=0?report.searchCalls:null};
}
export function parseReview(report,cards,input){
 if(report?.version===1&&report.status==='review_checkpoint')return readReviewCheckpoint(report,cards,input);
 const findings=[],rejected=[];
 for(const seg of evidenceSegments(report)){
  const header=seg.excerpt.split(/\r?\n/,1)[0];
  const m=/^\s*(?:\*\*)?\d{1,2}[.)]\s+((?:activity|supplement|unified-supplement)-\d+)\s+—\s+(.+?)\s+—\s+(.+?)\s+—\s+(\d{4}-\d{2}-\d{2})\s+—\s+(OPEN\s+([0-2]\d:[0-5]\d)\s*[-–—]\s*([0-2]\d:[0-5]\d)|CLOSED|UNKNOWN)(?=\s|$|[.(])/i.exec(header);
  if(!m){rejected.push({id:seg.id,reason:'INVALID_REVIEW_HEADER'});continue;}
  const card=cards.find(c=>c.id===m[1]);
  if(!card||clean(card.name)!==clean(m[2])||clean(card.place)!==clean(m[3])){rejected.push({id:seg.id,reason:'IDENTITY_MISMATCH'});continue;}
  const date=m[4];
  if(!iso(date)||date<input.startDate||date>input.endDate){rejected.push({id:seg.id,reason:'DATE_OUTSIDE_TRIP'});continue;}
  const state=m[5].toUpperCase().startsWith('OPEN')?'open':m[5].toLowerCase();
  if(state==='open'&&(minute(m[6])===null||minute(m[7])===null||minute(m[7])<=minute(m[6]))){rejected.push({id:seg.id,reason:'INVALID_OPENING_HOURS'});continue;}
  findings.push({activityId:card.id,date,state,start:state==='open'?m[6]:null,end:state==='open'?m[7]:null,sources:seg.sources??[{url:seg.url,title:seg.title}],evidence:seg.excerpt,status:'source_review_candidate'});
 }
 return {findings,rejected};
}
export function applyReview(cards,findings){
 const reviewed=[],planningCards=[];
 for(const c of cards){
  const observations=findings.filter(f=>f.activityId===c.id);
  const dates=[...new Set(observations.map(f=>f.date))].sort();
  const windows={},closed=[],conflicts=[],unresolved=[];
  const original=c.calendar??{};
  // A compound, season-uncertain identity needs a separate identity review.
  const identityReviewRequired=original.type==='range'&&!original.dateFrom&&(/\s\/\s|فعاليات موسم|مواسم سابقة/.test(c.name??'')||/ممكن وجود|قد تتوفر|مواسم سابقة|محتمل|previous season/i.test(c.description??''));
  for(const d of dates){
   const f=observations.filter(x=>x.date===d),states=new Set(f.map(x=>x.state)),open=f.filter(x=>x.state==='open');
   const signatures=new Set(open.map(x=>x.start+'|'+x.end));
   const outsideSeason=(original.dateFrom&&d<original.dateFrom)||(original.dateTo&&d>original.dateTo);
   const outsideRule=original.type==='weekly'&&original.weekdays?.length&&!original.weekdays.includes(new Date(d+'T12:00:00Z').getUTCDay());
   if(states.size>1||signatures.size>1||(open.length&&(original.excludedDates?.includes(d)||outsideSeason||outsideRule))){conflicts.push(d);continue;}
   if(states.has('closed')){closed.push(d);continue;}
   if(states.has('unknown')){unresolved.push(d);continue;}
   if(open.length)windows[d]={start:open[0].start,end:open[0].end};
  }
  const excludedDates=[...new Set([...(c.calendar?.excludedDates??[]),...closed])].sort();
  const eligibleDates=Object.keys(windows).filter(d=>!excludedDates.includes(d)&&!conflicts.includes(d));
  const sourceReview={status:identityReviewRequired?'identity_review_required':conflicts.length?'conflicting_evidence':eligibleDates.length?'review_candidate':closed.length?'closure_reported':'unresolved',observations,eligibleDates:identityReviewRequired?[]:eligibleDates,excludedDates,conflicts,unresolved,identityReviewRequired,independentOrganizerConfirmation:false};
  reviewed.push({...c,sourceReview});
  if(identityReviewRequired||!eligibleDates.length||!original.visitMinutes)continue;
  // A candidate day outside an explicitly stated event season is conflicting.
  const allowed=eligibleDates.filter(d=>(!original.dateFrom||d>=original.dateFrom)&&(!original.dateTo||d<=original.dateTo));
  if(!allowed.length)continue;
  if(original.type==='fixed'){
   const w=windows[c.date];if(!allowed.includes(c.date)||!w||w.start!==c.start||w.end!==c.end)continue;
   planningCards.push({...c,calendar:{...original,eligibleDates:allowed,excludedDates,exceptionCheckPending:false,warnings:[]}});continue;
  }
  // A permanent place with no general opening pattern may acquire exact
  // reviewed date windows. Do not infer recurrence or change the original.
  const type=original.type==='unknown'&&c.kind==='place'?'range':original.type;
  if(!['range','weekly','daily'].includes(type))continue;
  const first=windows[allowed[0]];
  planningCards.push({...c,calendar:{...original,type,eligibleDates:allowed,excludedDates,openingStart:first.start,openingEnd:first.end,dateWindows:Object.fromEntries(allowed.map(d=>[d,windows[d]])),exceptionCheckPending:false,warnings:[]}});
 }
 return {reviewed,planningCards};
}
export async function enrichResearch(body,baseline,{env=process.env,fetcher=fetch,store,discoverer=discover,allowSupplement=true,modelBudgetProfile='legacy'}={}){
 const input=research(body),p=planningInput(body.planning);
 assert(p,'المراجعة تتطلب إعدادات المعاينة');
 assert((Date.parse(input.endDate)-Date.parse(input.startDate))/86400000<45,'مدة الرحلة لا تتجاوز 45 يومًا');
 assert(Array.isArray(baseline?.cards)&&baseline.cards.length<=candidateBudget(modelBudgetProfile).primary,'مرشحات البحث غير صالحة');
 const reviewBudget=reviewOperationBudget(modelBudgetProfile,'review'),supplementBudget=reviewOperationBudget(modelBudgetProfile,'supplement');
 const cards=baseline.cards,attempts=[],errors=[];
 let findings=[],reviewRejected=[],supplemental=[];
 if(cards.length){
  attempts.push({stage:'review',...reviewBudget,status:'started'});
  try{
   const r=await discoverer({destination:input.destination,startDate:input.startDate,endDate:input.endDate,candidates:cards.map(c=>({id:c.id,name:c.name,place:c.place,sourceHints:c.sources?.map(x=>x.url).slice(0,4),fields:['date','hours','closure','price','booking']}))},{env,fetcher,profile:'review',...(modelBudgetProfile==='legacy'?{}:{modelBudgetProfile})});
   ({findings,rejected:reviewRejected}=parseReview(r,cards,input));
   Object.assign(attempts.at(-1),{status:'completed',searchCalls:r.searchCalls,usage:r.usage??null});
   store?.rememberSources(input.destination,r.sources,r.checkedAt);
  }catch(e){attempts.at(-1).status='failed';errors.push({stage:'review',code:safeCode(e)});}
 }
 const {reviewed,planningCards}=applyReview(cards,findings);
 const preview=buildPreview(planningCards,input,p);
 preview.unscheduled.push(...reviewed.filter(c=>!planningCards.some(x=>x.id===c.id)).map(c=>({id:c.id,reason:c.sourceReview.identityReviewRequired?'ACTIVITY_IDENTITY_REVIEW_REQUIRED':c.sourceReview.status==='conflicting_evidence'?'CONFLICTING_SOURCE_EVIDENCE':'REVIEW_WINDOW_OR_DURATION_MISSING'})));
 preview.notes.push('المراجعة الثانية استشهادات بحث جديدة، لا تحقق مستقل من محتوى صفحة المنظم؛ البرنامج غير قابل للاعتماد.');
 // At most one additional discovery, only after a completed review, or when no baseline candidates exist.
 if(allowSupplement&&preview.coverageQuality.undercoveredDates.length&&(!cards.length||attempts[0]?.status==='completed')){
  attempts.push({stage:'supplement',...supplementBudget,status:'started'});
  try{
   const r=await discoverer({...input,uncoveredDates:preview.coverageQuality.undercoveredDates,coverageGaps:preview.coverageQuality.days.filter(d=>d.needsDiscovery).map(d=>({date:d.date,additionalActivityCount:Math.max(0,d.minActivities-d.activityCount),additionalActivityMinutes:Math.max(0,d.minActivityMinutes-d.activityMinutes)})),excludedNames:cards.map(c=>c.name)},{env,fetcher,profile:'supplement',...(modelBudgetProfile==='legacy'?{}:{modelBudgetProfile})});
   const segments=evidenceSegments(r),raw=extractLocal(segments),result=normalizeActivities(raw,segments,input,{allowEmpty:true,modelBudgetProfile}),seen=new Set(cards.map(c=>key(c)));
   supplemental=result.cards.filter(c=>{
    const k=key(c);
    if(seen.has(k)){return false}
    seen.add(k);return true;
   }).slice(0,candidateBudget(modelBudgetProfile).supplement).map((c,i)=>({...c,id:'supplement-'+(i+1),sourceReview:{status:'not_reviewed',independentOrganizerConfirmation:false}}));
   Object.assign(attempts.at(-1),{status:'completed',searchCalls:r.searchCalls,usage:r.usage??null,unparsedBlocks:raw.unparsed.length});
   store?.rememberSources(input.destination,r.sources,r.checkedAt);
  }catch(e){attempts.at(-1).status='failed';errors.push({stage:'supplement',code:safeCode(e)});}
 }
 return {status:'enriched_candidates',canApprove:false,cards:reviewed,supplementalCandidates:supplemental,preview,verificationQueue:verificationQueue([...reviewed,...supplemental],preview),reviewRejected,reviewEvidenceCount:findings.length,attempts,errors,budget:{maxAdditionalRequests:2,maxAdditionalToolCalls:reviewBudget.maxToolCalls+supplementBudget.maxToolCalls,maxAdditionalOutputTokens:reviewBudget.maxOutputTokens+supplementBudget.maxOutputTokens,notFinancialCap:true},note:'مراجعة مصدر ثانية عبر البحث، وليست إثباتًا مباشرًا من المنظم. الأسعار والحجوزات لا تعتمد آليًا؛ الأنشطة التكميلية تحتاج مراجعة لاحقة.'};
}
