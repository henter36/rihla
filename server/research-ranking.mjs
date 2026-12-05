// Internal relevance and MMR. Scores are not probabilities, verified hours,
// travel estimates or public ratings. All inputs must be internal observations.
import {straightLineMeters} from './research-geography.mjs';
import {minute,iso} from './research-calendar.mjs';
export const RANKING=Object.freeze({weights:Object.freeze({preference:0.40,source:0.25,proximity:0.15,opening:0.15,crowd:0.05}),redundancy:0.15,proximityScaleMeters:3000,crowdMaxAgeMs:86400000});
const text=x=>typeof x==='string'&&x.trim().length>0;
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
function secureUrl(raw){
 try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!!u.hostname}catch{return false}
}
function cited(c){
 return text(c.source?.excerpt)&&text(c.name)&&text(c.place)&&norm(c.source.excerpt).includes(norm(c.name))&&norm(c.source.excerpt).includes(norm(c.place))&&secureUrl(c.source.url);
}
function validReview(r,c,date,start,end){
 return r.activityId===c.id&&r.date===date&&r.state==='open'&&minute(r.start)!==null&&minute(r.end)!==null&&minute(r.start)<=start&&minute(r.end)>=end&&text(r.evidence)&&r.sources?.some(s=>secureUrl(s.url));
}
function dateField(f,date){
 if(f.field==='specificDate'){return f.value===date}
 if(f.field==='dateRange'){return iso(f.value?.from)&&iso(f.value?.to)&&f.value.from<=date&&date<=f.value.to}
 if(f.field==='weeklyRecurrence'){return Array.isArray(f.value)&&f.value.includes(new Date(date+'T12:00:00Z').getUTCDay())}
 return false;
}
function sourceScore(c,choice){
 const date=choice.day.date,start=choice.activity.start,end=start+choice.activity.duration;
 const fields=(c.fields??[]).filter(f=>f.status==='direct_text_observation'&&f.sourcePeriodYear===null&&secureUrl(f.url)&&text(f.evidence));
 const review=(c.sourceReview?.observations??[]).some(r=>validReview(r,c,date,start,end));
 const venue=fields.some(f=>f.field==='venue'&&norm(f.value)===norm(c.place));
 const dated=fields.some(f=>dateField(f,date));
 const hours=fields.some(f=>f.field==='openingHours'&&minute(f.value?.start)!==null&&minute(f.value?.end)!==null&&minute(f.value.start)<=start&&minute(f.value.end)>=end);
 // Duplicating sources cannot increase credit. Completeness is not authority.
 return Number(cited(c))*0.15+Number(review)*0.35+Number(venue)*0.15+Number(dated)*0.15+Number(hours)*0.20;
}
function preferenceScore(decision){
 if(!Number.isFinite(decision?.score)){return null}
 return Math.max(-1,Math.min(1,decision.score/4));
}
function openingScore(c,choice){
 const cal=c.calendar,date=choice.day.date;
 if(!cal?.eligibleDates?.includes(date)||cal.excludedDates?.includes(date)||cal.exceptionCheckPending||cal.warnings?.includes('SCHEDULE_TEXT_UNCERTAIN')){return null}
 const w=cal.dateWindows?.[date];
 if(cal.dateWindows&&!w){return null}
 const lo=minute(w?.start??cal.openingStart),hi=minute(w?.end??cal.openingEnd),a=choice.activity;
 if(lo===null||hi===null||a.start<lo||a.start+a.duration>hi){return null}
 return 1;
}
function proximityScore(c,choice,points){
 const p=points?.get(c.id);
 if(!p){return null}
 const sorted=[...choice.day.activities].sort((a,b)=>a.start-b.start);
 const before=sorted.filter(a=>a.start<=choice.activity.start).at(-1);
 const after=sorted.find(a=>a.start>choice.activity.start);
 const neighbors=[before,after].filter(Boolean);
 if(!neighbors.length||neighbors.some(a=>!points.has(a.id))){return null}
 const mean=neighbors.reduce((n,a)=>n+straightLineMeters(p,points.get(a.id)),0)/neighbors.length;
 return 1/(1+mean/RANKING.proximityScaleMeters);
}
function crowdScore(c,choice,crowd,now){
 const f=crowd?.get(c.id);
 if(!f||!Number.isFinite(now)||f.id!==c.id||f.name!==c.name||f.place!==c.place||f.date!==choice.day.date||!secureUrl(f.sourceUrl)){return null}
 const checked=Date.parse(f.checkedAt),expires=Date.parse(f.expiresAt);
 if(!Number.isFinite(checked)||!Number.isFinite(expires)||checked>now||now-checked>RANKING.crowdMaxAgeMs||expires<=now||expires-checked>RANKING.crowdMaxAgeMs){return null}
 if(!Number.isFinite(f.occupancyFraction)||f.occupancyFraction<0||f.occupancyFraction>1||f.status!=='measured'){return null}
 if(!Number.isInteger(f.start)||!Number.isInteger(f.end)||f.start>choice.activity.start||f.end<choice.activity.start+choice.activity.duration){return null}
 return 1-f.occupancyFraction;
}
export function evaluateCandidate(c,choice,{decision,points,crowd,now}={}){
 const values={preference:preferenceScore(decision),source:sourceScore(c,choice),proximity:proximityScore(c,choice,points),opening:openingScore(c,choice),crowd:crowdScore(c,choice,crowd,now)};
 // Missing evidence contributes zero; weights are never redistributed.
 const score=Object.entries(RANKING.weights).reduce((n,[k,w])=>n+w*(values[k]??0),0);
 return {score,values};
}
export function redundancy(a,b){
 if(norm(a.place)&&norm(a.place)===norm(b.place)){return 1}
 const x=new Set(a.tags??[]),y=new Set(b.tags??[]);
 // Missing category information is not evidence of novelty.
 if(!x.size||!y.size){return 1}
 return [...x].filter(k=>y.has(k)).length/new Set([...x,...y]).size;
}
export function marginalRank(relevance,card,selected){
 const max=selected.reduce((n,s)=>Math.max(n,redundancy(card,s)),0);
 return relevance-RANKING.redundancy*max;
}
export function diversityPenalty(cards){
 let pairs=0,total=0;
 for(let i=0;i<cards.length;i++){
  for(let j=0;j<i;j++){pairs++;total+=redundancy(cards[i],cards[j])}
 }
 return pairs?RANKING.redundancy*total/pairs:0;
}
