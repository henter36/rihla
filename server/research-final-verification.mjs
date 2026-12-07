// Internal readiness audit; it does not change tentative itinerary approval.
import {registeredSourceScope} from './research-source-coverage.mjs';
import {approvedURL} from './research-source-inspection.mjs';
import {organizerSessionEvidence,corroboratedOrganizerClaims} from './research-organizer-evidence.mjs';
const minutes=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)?Number(s.slice(0,2))*60+Number(s.slice(3)):null;
function sourceEvidence(record,context){
 const {inspection,registry,destination,hosts}=context,rows=[];
 for(const f of record.fields??[]){
  if(f?.sourcePeriodYear!==null||!f.url||!f.retrievedAt||!f.sha256)continue;
  const url=approvedURL(f.url,hosts);
  if(!url)continue;
  const page=(inspection.pages??[]).find(p=>p.url===url&&p.status==='retrieved'&&p.sha256===f.sha256&&p.retrievedAt===f.retrievedAt&&(p.activities??[]).some(a=>a.activityId===record.id));
  if(!page)continue;
  rows.push({field:f.field,value:f.value??null,url,retrievedAt:f.retrievedAt,scope:registeredSourceScope(registry,destination,url)});
 }
 return rows;
}
function windowMatches(day,stop,record){
 const window=record.planningWindows?.[day.date],lo=minutes(window?.start),hi=minutes(window?.end);
 if(record.planningWindowBasis==='fixed_session'){
  return stop.fixed===true&&lo!==null&&hi!==null&&hi>lo&&stop.start===lo&&stop.start+stop.duration===hi;
 }
 return lo!==null&&hi!==null&&hi>lo&&stop.start>=lo&&stop.start+stop.duration<=hi;
}
function visitDiagnostics(day,stop,record){
 const reasons=new Set(record.issues??[]);
 const identityMatches=record.name===stop.title&&record.place===stop.place&&!record.sourceReview?.identityReviewRequired;
 if(!identityMatches)reasons.add('IDENTITY_REVIEW_REQUIRED');
 if(record.sourceReview?.excludedDates?.includes(day.date))reasons.add('VISIT_DATE_RESTRICTED');
 if(record.sourceReview?.conflicts?.length)reasons.add('VISIT_EVIDENCE_CONFLICT');
 if(record.sourceReview?.eligibleDates&&!record.sourceReview.eligibleDates.includes(day.date))reasons.add('VISIT_DATE_NOT_REVIEWED');
 if(record.status&&record.status!=='tentative_review_window')reasons.add('VISIT_EVIDENCE_NOT_REVIEWED');
 if(!windowMatches(day,stop,record))reasons.add('VISIT_WINDOW_NOT_ESTABLISHED');
 return {reasons,identityMatches};
}
function assessStop(day,stop,record,context){
 const base={activityId:stop.id,date:day.date};
 if(stop.provenance==='user_added'||stop.id.startsWith('user-fixed-'))return {...base,status:'traveler_supplied',reasons:[]};
 if(!record)return {...base,status:'incomplete',reasons:['RESEARCH_RECORD_MISSING']};
 const {reasons,identityMatches}=visitDiagnostics(day,stop,record);
 // Do not attribute source or entrance evidence to an ambiguous or different venue.
 const sources=identityMatches?sourceEvidence(record,context):[];
 const scoped=sources.filter(s=>['organizers','local_institutions'].includes(s.scope?.category));
 const accessPoints=scoped.filter(s=>s.field==='reportedAccessCoordinates');
 const organizerClaims=identityMatches?organizerSessionEvidence(record,day,stop,context):[];
 const corroboratedOrganizers=corroboratedOrganizerClaims(organizerClaims,record,day,stop,context);
 // A registered source, published point or reviewed window is not sufficient.
 for(const reason of ['ACTIVITY_AUTHORITY_NOT_ESTABLISHED','ACCESS_RESTRICTIONS_NOT_VERIFIED','NAVIGATION_POINT_NOT_VERIFIED','ROUTE_NOT_VERIFIED'])reasons.add(reason);
 return {...base,status:'incomplete',reasons:[...reasons],directSources:sources,registeredPrimarySourceCount:new Set(scoped.map(s=>s.url)).size,organizerClaims,corroboratedOrganizers,reportedEntranceCoordinates:accessPoints.map(s=>({point:s.value,url:s.url,retrievedAt:s.retrievedAt}))};
}
export function finalVerificationAudit(result,{inspection={},registry,destination,hosts=new Set()}={}){
 const records=new Map((result?.activities??[]).map(a=>[a.id,a])),context={inspection,registry,destination,hosts};
 const stops=(result?.preview?.trip?.days??[]).flatMap(day=>(day.activities??[]).map(stop=>assessStop(day,stop,records.get(stop.id),context)));
 const incomplete=stops.filter(s=>s.status==='incomplete');
 return {status:'internal_readiness_audit',stops,scheduled:stops.length,incomplete:incomplete.length,travelerSupplied:stops.length-incomplete.length,ready:0,routeReviewRequired:incomplete.length>0,canApprove:false};
}
