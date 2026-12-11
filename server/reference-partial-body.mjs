// Recover only whole, schema-checked days from a completed structured
// response. Never repair truncated JSON, claim completeness or retry.
import {restoreConditionalReferencePlan} from './reference-draft-snapshot.mjs';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';
const fail=()=>Object.assign(new Error('REFERENCE_PARTIAL_INVALID'),{code:'REFERENCE_PARTIAL_INVALID'});
const DAY=86400000;
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
 Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
export function referenceDateCoverage(days,{startDate,endDate}={}){
 const dates=days.map(day=>day.date);
 if(!dates.length||dates.length>GENERATION_LIMITS.days||dates.some((d,i)=>!date(d)||(i>0&&dates[i-1]>=d))){
  return {status:'invalid',missingDates:[]};
 }
 if(dates.some(d=>startDate&&d<startDate||endDate&&d>endDate)){
  return {status:'invalid',missingDates:[]};
 }
 if(!startDate||!endDate){return {status:'complete',missingDates:[]}}
 const first=Date.parse(startDate),last=Date.parse(endDate);
 if(!date(startDate)||!date(endDate)||last<first||(last-first)/DAY>=GENERATION_LIMITS.days){
  return {status:'invalid',missingDates:[]};
 }
 const present=new Set(dates),missingDates=[];
 for(let at=first;at<=last;at+=DAY){
  const d=new Date(at).toISOString().slice(0,10);
  if(!present.has(d)){missingDates.push(d)}
 }
 return {status:missingDates.length?'partial':'complete',missingDates};
}
export function referencePartialBody({plan,startDate,endDate}={}){
 const checked=restoreConditionalReferencePlan(plan);
 const coverage=referenceDateCoverage(checked.days,{startDate,endDate});
 if(coverage.status!=='partial'){throw fail()}
 return {kind:'reference_partial_fixture',version:1,plan:checked,startDate,endDate};
}
export function readReferencePartialBody(body){
 if(body?.kind!=='reference_partial_fixture'||body.version!==1||Object.keys(body).length!==5){throw fail()}
 const {plan,startDate,endDate}=referencePartialBody(body);
 return {status:'partial_plan',plan,missingDates:referenceDateCoverage(plan.days,{startDate,endDate}).missingDates};
}
