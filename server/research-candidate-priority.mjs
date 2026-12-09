// Rank attributed candidates for review, not as evidence of availability.
import {activityTags} from './research-activity-preferences.mjs';

function priority(card,counts,preferences,targetDates){
 const c=card.calendar,dates=c.eligibleDates.filter(d=>!targetDates||targetDates.has(d));
 const ready=dates.length>0&&c.openingStart&&c.openingEnd&&c.visitMinutes&&!c.exceptionCheckPending&&!c.warnings.includes('SCHEDULE_TEXT_UNCERTAIN');
 const tags=activityTags(card.name);
 const interest=tags.filter(t=>(preferences?.interests??[]).includes(t)).length-tags.filter(t=>(preferences?.deprioritize??[]).includes(t)).length;
 return {ready:!!ready,least:ready?Math.min(...dates.map(d=>counts.get(d)??0)):Infinity,interest};
}
function better(a,b){
 if(a.ready!==b.ready)return a.ready;
 if(a.least!==b.least)return a.least<b.least;
 return a.interest>b.interest;
}
function countPossibleDay(card,counts,targetDates){
 const day=card.calendar.eligibleDates.filter(d=>!targetDates||targetDates.has(d)).reduce((a,d)=>(counts.get(d)??0)<(counts.get(a)??0)?d:a);
 counts.set(day,(counts.get(day)??0)+1);
}
// Preserve original identity and ordering for identity-bound reviews.
export function prioritizeResearchCandidates(cards,limit,preferences,targetDates){
 if(cards.length<=limit)return [...cards];
 const pending=[...cards],selected=new Set(),counts=new Map();
 while(selected.size<limit&&pending.length){
  let best=0,score=priority(pending[0],counts,preferences,targetDates);
  for(let i=1;i<pending.length;i++){
   const next=priority(pending[i],counts,preferences,targetDates);
   if(better(next,score)){best=i;score=next}
  }
  const [card]=pending.splice(best,1);
  selected.add(card.id);
  if(score.ready)countPossibleDay(card,counts,targetDates);
 }
 return cards.filter(c=>selected.has(c.id));
}
