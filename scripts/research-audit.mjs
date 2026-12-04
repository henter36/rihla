import { readFileSync } from 'node:fs';
import { applyReview } from '../server/research-enrich.mjs';
import { buildPreview, planningInput } from '../server/research-plan.mjs';
import { research } from '../server/validate.mjs';
const path='.rihla-research/enriched.json';
try{
 const saved=JSON.parse(readFileSync(path,'utf8'));
 const input=research(saved.input),p=planningInput(saved.input.planning);
 if(!p||!Array.isArray(saved.result?.cards))throw Error('Invalid saved enrichment');
 const cards=saved.result.cards;
 // Historical review only: strip no text or fabricate citation spans. Any
 // observation with mixed trailing sources is withheld pending a new review.
 const contaminated=/\n\s*(?:Notes\s*(?:\/|:)|If you want|Important notes|ملاحظات مهمة)/i;
 const old=cards.flatMap(c=>c.sourceReview?.observations??[]);
 const findings=old.filter(f=>!contaminated.test(f.evidence??''));
 const {reviewed,planningCards}=applyReview(cards,findings);
 const preview=buildPreview(planningCards,input,p);
 console.log(JSON.stringify({status:'historical_quality_audit',providerRequests:0,canApprove:false,originalActivityCount:saved.result.preview?.coverage?.scheduledActivities??null,activityCount:preview.coverage.scheduledActivities,coverageQuality:preview.coverageQuality,identityReviewRequired:reviewed.filter(c=>c.sourceReview.identityReviewRequired).map(c=>({id:c.id,name:c.name})),withheldMixedObservations:old.length-findings.length,sourceReview:reviewed.map(c=>({id:c.id,status:c.sourceReview.status,eligibleDates:c.sourceReview.eligibleDates})),note:'مراجعة محلية لنتيجة محفوظة وليست تحققًا حيًا أو برنامجًا معتمدًا.'},null,2));
}catch(e){console.error(e.code==='ENOENT'?'No saved enrichment file found.':'Invalid saved enrichment file.');process.exitCode=1}
