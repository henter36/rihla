// Only the five public operator cases carry an externally fixed travel
// window. Never infer a travel time or reject a merely missing model field.
import {isDeepStrictEqual} from 'node:util';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {calibrationCase,calibrationRunIds} from './reference-whole-calibration-cases.mjs';
import {localInstant} from './research-transport.mjs';

const diagnostic=(code,subjectId=null,dayId=null)=>({code,dayId,subjectId});
const known=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
function caseFor(input){
 for(const run of calibrationRunIds){
  const row=calibrationCase(run);
  if(row.requestId===input?.requestId&&isDeepStrictEqual(referenceWholeInput(input),referenceWholeInput(row.input)))return row;
 }
 return null;
}
function outside(value,window){
 return window&&known(value)&&(Date.parse(value)<Date.parse(window.earliest)||Date.parse(value)>Date.parse(window.latest));
}
function timeIssue(start,end,scenario){
 return (scenario.arrival&&Number.isFinite(start)&&start<Date.parse(scenario.arrival.earliest))||
  (scenario.departure&&Number.isFinite(end)&&end>Date.parse(scenario.departure.latest));
}
function minutes(day,minute){
 if(!Number.isSafeInteger(minute)||minute<0||minute>1440)return Number.NaN;
 try{
  const date=minute===1440?new Date(Date.parse(day.date)+86400000).toISOString().slice(0,10):day.date;
  return Date.parse(localInstant(date,minute%1440,day.zone));
 }catch{return Number.NaN}
}
function dayIssues(day,scenario,issues){
 for(const visit of day.visits){
  if(timeIssue(minutes(day,visit.start),minutes(day,visit.start+visit.durationMinutes),scenario)){
   issues.push(diagnostic('CALIBRATION_TRAVEL_WINDOW_CONFLICT',visit.id,day.id));
  }
 }
 for(const leg of day.legs){
  if(timeIssue(known(leg.departAt)?Date.parse(leg.departAt):Number.NaN,known(leg.arriveAt)?Date.parse(leg.arriveAt):Number.NaN,scenario)){
   issues.push(diagnostic('CALIBRATION_TRAVEL_WINDOW_CONFLICT',leg.id,day.id));
  }
 }
}
function segmentIssues(journey,scenario,issues){
 for(const segment of journey.travelSegments){
  if(segment.role==='outbound'&&outside(segment.arriveAt,scenario.arrival)||
     segment.role==='return'&&outside(segment.departAt,scenario.departure)){
   issues.push(diagnostic('CALIBRATION_TRAVEL_WINDOW_CONFLICT',segment.id));
  }
 }
}
export function inspectCalibrationScenario(input,journey){
 const row=caseFor(input);
 if(!row)return [];
 const {scenario}=row,issues=[];
 if(!scenario.arrival&&!scenario.departure&&!scenario.returnArrivalDate)return issues;
 if(scenario.returnArrivalZone&&journey.origin.zone!==scenario.returnArrivalZone){
  issues.push(diagnostic('CALIBRATION_RETURN_DAY_CONFLICT'));
 }
 segmentIssues(journey,scenario,issues);
 const bindings=new Map(journey.dayBindings.map(binding=>[binding.dayId,binding.stopId]));
 for(const day of journey.referencePlan.days){
  if(scenario.returnArrivalDate===day.date&&bindings.get(day.id)!=='origin'){
   issues.push(diagnostic('CALIBRATION_RETURN_DAY_CONFLICT',null,day.id));
  }
  if(bindings.get(day.id)!=='origin')dayIssues(day,scenario,issues);
 }
 return issues;
}
