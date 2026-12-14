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

// v28 suggestions live in the plan, never in the original timing. All
// callers supply shape-checked values; this diagnoses inconsistencies only.
function suggestedDateIssues(dates,timing){
 const field='plan.suggestedDates',issues=dateRangeIssues(dates,field);
 if(dates.source!=='suggestion'||!validDate(dates.startDate)||!validDate(dates.endDate)){
  issues.push(issue('SUGGESTED_DATE_PAIR_INVALID',field));
  return issues;
 }
 if(timing.startDate!==null&&dates.startDate!==timing.startDate||
  timing.endDate!==null&&dates.endDate!==timing.endDate){
  issues.push(issue('SUGGESTION_CHANGES_KNOWN_DATE',field));
 }
 const w=timing.window;
 if(w!==null&&(w.startDate!==null&&dates.startDate<w.startDate||
  w.endDate!==null&&dates.endDate>w.endDate)){
  issues.push(issue('SUGGESTION_OUTSIDE_WINDOW',field));
 }
 return issues;
}
function suggestedProgramIssues(program,dates,context){
 if(program===null){return []}
 const field='plan.suggestedProgram',issues=[];
 const daily=program.referencePlan??program,party=context.party.value;
 if(program.referencePlan){
  if(party===null||context.origin.value===null||context.returnCity.value===null){
   issues.push(issue('SUGGESTED_WHOLE_JOURNEY_CONTEXT_MISSING',field));
  }
  if(program.startDate!==dates.startDate||program.endDate!==dates.endDate){
   issues.push(issue('SUGGESTED_PROGRAM_DATE_MISMATCH',field));
  }
  if(party!==null&&(program.travelers.adults!==party.adults||program.travelers.children!==party.children)){
   issues.push(issue('SUGGESTED_PROGRAM_PARTY_MISMATCH',field));
  }
 }
 const days=daily.days,first=Date.parse(dates.startDate),last=Date.parse(dates.endDate);
 // Check the returned days; do not allocate a potentially enormous date range.
 if(days.length!==(last-first)/86400000+1||
  days.some((day,i)=>!validDate(day.date)||Date.parse(day.date)!==first+i*86400000)){
  issues.push(issue('SUGGESTED_PROGRAM_DATE_COVERAGE',field));
 }
 return issues;
}
export function inspectUnifiedSuggestedPlan(plan,{timing,context}){
 const hasDates=Object.hasOwn(plan,'suggestedDates'),hasProgram=Object.hasOwn(plan,'suggestedProgram');
 // Old saved records do not gain dates or change meaning during a read.
 if(!hasDates&&!hasProgram){return []}
 if(!hasDates||!hasProgram){return [issue('SUGGESTED_PLAN_FIELDS_INCOMPLETE','plan')]}
 const dates=plan.suggestedDates,issues=suggestedDateIssues(dates,timing);
 const party=context.party.value;
 if(plan.estimatedCost!==null&&(plan.estimatedCost.unit!=='party'||party===null)){
  issues.push(issue('SUGGESTED_GROUP_ESTIMATE_REVIEW','plan.estimatedCost'));
 }
 if(!issues.some(x=>x.code==='SUGGESTED_DATE_PAIR_INVALID'||x.code==='REVERSED_DATE_RANGE')){
  const duration=(Date.parse(dates.endDate)-Date.parse(dates.startDate))/86400000+1;
  if(plan.suggestedDurationDays!==null&&plan.suggestedDurationDays!==duration){
   issues.push(issue('SUGGESTED_DURATION_MISMATCH','plan.suggestedDurationDays'));
  }
  issues.push(...suggestedProgramIssues(plan.suggestedProgram,dates,context));
 }
 return issues;
}
