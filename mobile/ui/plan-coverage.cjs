// Count requested civil dates, not the number of day objects. Multiple zones
// may share a date and the return may arrive outside the requested interval.
module.exports=function planCoverage(journey){
 const dates=new Set(journey.referencePlan.days.map(day=>day.date));
 const missing=[];
 let total=0,done=0;
 const end=Date.parse(journey.endDate);
 for(let at=Date.parse(journey.startDate);at<=end;at+=86400000){
  const date=new Date(at).toISOString().slice(0,10);
  total++;
  if(dates.has(date))done++;
  else missing.push(date);
 }
 return {missing,progress:{done,total}};
};
