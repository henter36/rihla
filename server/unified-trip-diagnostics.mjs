// Internal diagnostics for shape-validated proposed #598 inputs and outcomes.
// These checks report inconsistencies; they do not choose intent, generate dates,
// verify sources, authorize references, dispatch a model or write a trip.
const issue=(code,field)=>({code,field});
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
 Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;

function dateRangeIssues(range,field){
 const {startDate,endDate}=range;
 const issues=[];
 if(startDate!==null&&!validDate(startDate)){issues.push(issue('INVALID_DATE',field+'.startDate'))}
 if(endDate!==null&&!validDate(endDate)){issues.push(issue('INVALID_DATE',field+'.endDate'))}
 if(validDate(startDate)&&validDate(endDate)&&startDate>endDate){issues.push(issue('REVERSED_DATE_RANGE',field))}
 return issues;
}

export function inspectUnifiedTiming(timing){
 // A holiday window is not a pair of confirmed travel dates. In particular,
 // do not fill a missing date or require a model-proposed date to match it.
 const issues=dateRangeIssues(timing,'timing');
 if(timing.window!==null){issues.push(...dateRangeIssues(timing.window,'timing.window'))}
 return issues;
}

export function inspectUnifiedRequest(request){
 const issues=inspectUnifiedTiming(request.timing);
 if((request.tripId===null)!==(request.baseRevision===null)){
  issues.push(issue('TRIP_REVISION_PAIR_MISMATCH','baseRevision'));
 }
 const party=request.context.party.value;
 if(party!==null&&party.ages.length!==party.children){
  issues.push(issue('CHILD_AGE_COUNT_MISMATCH','context.party.value.ages'));
 }
 return issues;
}

function collectIds(items,field,issues){
 const ids=new Set();
 for(const item of items){
  if(ids.has(item.id)){issues.push(issue('DUPLICATE_ID',field))}
  ids.add(item.id);
 }
 return ids;
}

export function inspectUnifiedFlexibleOutcome(outcome){
 const issues=[];
 const {plan}=outcome;
 const stops=collectIds(plan.stops,'plan.stops',issues);
 const sources=collectIds(outcome.sources,'sources',issues);
 if(plan.estimatedCost!==null&&plan.estimatedCost.min>plan.estimatedCost.max){
  issues.push(issue('REVERSED_COST_RANGE','plan.estimatedCost'));
 }
 for(const [i,experience] of plan.experiences.entries()){
  if(!stops.has(experience.stopId)){issues.push(issue('UNKNOWN_STOP_REFERENCE','plan.experiences.'+i+'.stopId'))}
  if(experience.sourceIds.some(id=>!sources.has(id))){
   issues.push(issue('UNKNOWN_SOURCE_REFERENCE','plan.experiences.'+i+'.sourceIds'));
  }
 }
 return issues;
}
