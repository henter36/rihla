// Target a date/window gap only, using the same cited-review parser.
// Search output is provisional, not proof of authority or ticket availability.
import {parseReview} from './research-enrich.mjs';
const records=saved=>[...(saved.result.cards??[]),...(saved.result.supplementalCandidates??[])];
export function criticalReviewTargets(saved,result,diagnosis){
 const byId=new Map(records(saved).map(c=>[c.id,c]));
 const pending=new Set((result.activities??[]).filter(a=>a.status==='pending'&&a.issues?.includes('DATE_SPECIFIC_WINDOW_REQUIRED')).map(a=>a.id));
 return (diagnosis.candidates??[]).filter(d=>pending.has(d.activityId)&&byId.has(d.activityId)).map(d=>{
  const c=byId.get(d.activityId);
  return {id:c.id,name:c.name,place:c.place,originalName:d.target.name,fields:['date','hours','closure'],sourceHints:c.sources?.map(s=>s.url)??[]};
 });
}
function mergeCard(card,findings){
 const prior=card.sourceReview?.observations??[];
 const added=findings.filter(f=>f.activityId===card.id&&f.state!=='unknown');
 if(!added.length)return card;
 // Unknown is a lack of evidence, not an explicit closure. Retain every
 // previous OPEN/CLOSED observation so a conflicting new report cannot erase it.
 const knownDates=new Set(added.map(f=>f.date));
 const retained=prior.filter(f=>f.state!=='unknown'||!knownDates.has(f.date));
 return {...card,sourceReview:{...card.sourceReview,observations:[...retained,...added]}};
}
export function applyCriticalReview(saved,targets,report){
 const ids=new Set(targets.map(t=>t.id));
 const selected=records(saved).filter(c=>ids.has(c.id));
 const {findings,rejected}=parseReview(report,selected,saved.input);
 const merge=c=>ids.has(c.id)?mergeCard(c,findings):c;
 return {saved:{...saved,result:{...saved.result,cards:saved.result.cards.map(merge),supplementalCandidates:(saved.result.supplementalCandidates??[]).map(merge)}},findings:findings.length,rejected:rejected.length};
}
