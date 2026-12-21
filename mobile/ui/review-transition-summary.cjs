// Keep excluded claims separate from unmatched links in the current projection.
// A retained link can itself carry diagnostics. Count the affected day only once.
function transitionSummary(days){
 if(!days.length)return null;
 const summary={claimed:0,projected:0,excluded:0,unmatched:0,flagged:[]};
 for(const day of days){
  summary.claimed+=day.claimed;
  summary.projected+=day.projected;
  summary.excluded+=day.excluded;
  summary.unmatched+=day.unmatched;
  if(day.excluded||day.unmatched||day.legs.some(leg=>leg.diagnostics.length>0)){
   summary.flagged.push(day);
  }
 }
 return summary;
}
module.exports={transitionSummary};
