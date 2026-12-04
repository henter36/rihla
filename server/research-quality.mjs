// A minimum discovery coverage target, not a requirement to fill every
// minute or to book activities. Travel, meals and rest are not counted.
export function evaluateCoverage(preview,preferences=null){
 const days=(preview?.trip?.days??[]).map(d=>{
  const windowMinutes=Math.max(0,d.end-d.start);
  const minActivities=Math.min(windowMinutes>=360?2:windowMinutes>0?1:0,preferences?.maxDailyActivities??Infinity);
  const minActivityMinutes=Math.min(180,Math.ceil(windowMinutes*0.30),preferences?.maxDailyVisitMinutes??Infinity,preferences?.maxDailyActivities===0?0:Infinity,(preferences?.maxDailyActivities??Infinity)*(preferences?.maxVisitMinutes??1440));
  const intervals=(d.activities??[]).map(a=>[Math.max(d.start,a.start),Math.min(d.end,a.start+a.duration)]).filter(([s,e])=>Number.isFinite(s)&&Number.isFinite(e)&&e>s).sort((a,b)=>a[0]-b[0]);
  let activityMinutes=0,last=d.start;
  for(const [s,e] of intervals){activityMinutes+=Math.max(0,e-Math.max(last,s));last=Math.max(last,e);}
  const activityCount=intervals.length;
  const reasons=[];
  if(activityCount<minActivities)reasons.push('TOO_FEW_ACTIVITIES');
  if(activityMinutes<minActivityMinutes)reasons.push('INSUFFICIENT_ACTIVITY_TIME');
  return {date:d.date,dayId:d.id,windowMinutes,activityCount,activityMinutes,minActivities,minActivityMinutes,activityTimeRatio:windowMinutes?activityMinutes/windowMinutes:0,reasons,needsDiscovery:reasons.length>0};
 });
 return {policy:'minimum_discovery_coverage_v1',days,undercoveredDates:days.filter(d=>d.needsDiscovery).map(d=>d.date),activityMinutes:days.reduce((n,d)=>n+d.activityMinutes,0),windowMinutes:days.reduce((n,d)=>n+d.windowMinutes,0),note:'حد أدنى تجريبي لتوجيه الاكتشاف لا معيار اعتماد أو إلزام المستخدم بملء اليوم. لا يشمل التنقل والوجبات والراحة.'};
}
