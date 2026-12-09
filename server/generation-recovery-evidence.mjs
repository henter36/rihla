import {candidateBudget} from './research-model-budget.mjs';
// Validate recovered observations against the locally reconstructed targets
// before any later external work. No source fetch or model call happens here.
import {parseReview} from './research-enrich.mjs';
import {candidateSourceUrls} from './research-source-inspection.mjs';
import {iso,minute} from './research-calendar.mjs';
const fail=()=>Object.assign(new Error('STAGE_REQUIRES_REVIEW'),{code:'STAGE_REQUIRES_REVIEW'});
const norm=s=>typeof s==='string'?s.trim().replace(/\s+/g,' ').normalize('NFKC').toLocaleLowerCase('en'):'';
function validWindow(f){
 if(f.state!=='open'){return ['closed','unknown'].includes(f.state)&&f.start===null&&f.end===null}
 return minute(f.start)!==null&&minute(f.end)!==null&&minute(f.end)>minute(f.start);
}
export function assertRecoveredReview(report,cards,input){
 if(!Array.isArray(cards)||report?.status!=='review_checkpoint'||report.version!==1){throw fail()}
 const {findings}=parseReview(report,cards,input);
 const ids=new Set(cards.map(c=>c.id));
 for(const f of findings){
  if(!ids.has(f?.activityId)||!iso(f.date)||f.date<input.startDate||f.date>input.endDate||!validWindow(f)||f.status!=='source_review_candidate'){throw fail()}
 }
}
function attributedCards(saved,hosts){
 const jobs=new Map();
 for(const c of [...saved.result.cards,...(saved.result.supplementalCandidates??[])].slice(0,candidateBudget(saved.modelBudgetProfile).total)){
  for(const url of candidateSourceUrls(c,hosts)){
   if(!jobs.has(url)){jobs.set(url,new Map())}
   jobs.get(url).set(c.id,c);
  }
 }
 return jobs;
}
function assertPageActivities(page,related){
 if(page.status!=='retrieved'){return}
 const seen=new Set();
 for(const a of page.activities){
  const c=related.get(a.activityId);
  if(!c||seen.has(a.activityId)){throw fail()}
  seen.add(a.activityId);
  if(a.matchedEvents.some(e=>norm(e.name)!==norm(c.name)||norm(e.place)!==norm(c.place)||e.bookingConfirmed!==false)){throw fail()}
 }
 if(seen.size!==related.size){throw fail()}
}
export function assertRecoveredInspection(value,saved,{hosts,maxPages,onlyUrls}){
 const jobs=attributedCards(saved,hosts),seen=new Set();
 if(value.sourceRequests>maxPages){throw fail()}
 for(const p of value.pages){
  const related=jobs.get(p.url);
  if(!related||seen.has(p.url)||(onlyUrls&&!onlyUrls.includes(p.url))){throw fail()}
  seen.add(p.url);
  assertPageActivities(p,related);
 }
}
