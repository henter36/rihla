// A flexible-task proposal is part of the model's original claim. The
// submitted context remains immutable; dates here are validation bounds only.
import {validDate,travelDatesValid} from './reference-general-travel-dates.mjs';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';

const invalid=()=>Object.assign(new Error('GENERAL_MODEL_RESPONSE_INVALID'),{code:'GENERAL_MODEL_RESPONSE_INVALID'});
const hasUnknownDate=context=>context.startDate===null||context.endDate===null;
export function generalDateProposalContext(context,value,flexible,anchored=false){
 if(flexible!==hasUnknownDate(context)||anchored&&!validDate(context.requestReferenceDate))throw invalid();
 if(!flexible)return {context,conflict:false};
 if(value.result==='needs_input'){
  if(value.dateProposal!==null)throw invalid();
  return {context,conflict:false};
 }
 const proposal=value.dateProposal;
 if(!proposal||!validDate(proposal.startDate)||!validDate(proposal.endDate)||!proposal.reason.trim())throw invalid();
 const days=1+(Date.parse(proposal.endDate)-Date.parse(proposal.startDate))/86400000;
 if(days<1||days>GENERATION_LIMITS.days||proposal.durationDays!==days)throw invalid();
 const effective={...context,startDate:proposal.startDate,endDate:proposal.endDate};
 const conflicts=context.startDate!==null&&context.startDate!==effective.startDate||
  context.endDate!==null&&context.endDate!==effective.endDate||
  context.durationDays!==null&&context.durationDays!==undefined&&context.durationDays!==days||
  !travelDatesValid(effective,context.travelerScenario)||
  context.ownedAppointments.some(a=>a.date<effective.startDate||a.date>effective.endDate);
 return {context:effective,conflict:conflicts,past:anchored&&proposal.startDate<context.requestReferenceDate};
}
