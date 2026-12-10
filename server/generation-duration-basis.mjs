// #485: internal provenance classifier. No new source reads or public field
// until the approved contract is wired end to end.
import {organizerSessionEvidence} from './research-organizer-evidence.mjs';
import {validateModelVisitEstimateRecord} from './research-model-visit-estimate.mjs';

export function initialActivityDurationBasis(stop,day,{record,travelerAppointments=[],verificationContext}={}){
 if(stop.bookingKey)return undefined;
 const traveler=travelerAppointments.find(a=>a.id===stop.id&&a.title===stop.title&&a.place===stop.place&&a.duration===stop.duration);
 if(traveler&&!record)return 'traveler';
 if(!record||record.id!==stop.id||record.name!==stop.title||record.place!==stop.place||record.status!=='tentative_review_window'||record.issues?.length||record.sourceReview?.identityReviewRequired||record.sourceReview?.conflicts?.length)return undefined;
 // A valid eligible model estimate is distinct from a duration copied from
 // generated source prose. An opening-hours citation alone proves neither.
 if(record.planningVisitEstimate!==undefined){
  const estimate=validateModelVisitEstimateRecord(record.planningVisitEstimate);
  return !stop.fixed&&record.planningVisitMinutes===stop.duration&&estimate.minutes===stop.duration?'model_estimate':undefined;
 }
 // Published fixed session only when the existing source matcher supports
 // its exact identity and interval. Do not infer it from a fixed flag.
 if(record.planningWindowBasis==='fixed_session'&&verificationContext&&organizerSessionEvidence(record,day,stop,verificationContext).length)return 'published';
 return undefined;
}
