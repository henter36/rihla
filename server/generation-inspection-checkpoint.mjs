// Preserve the finite, already-extracted evidence used by reconciliation.
// Raw HTML/PDF, provider responses and unrelated page data never enter this projection.
import {approvedURL} from './research-source-inspection.mjs';
import {reportedOrganizers} from './research-organizer-evidence.mjs';
import {coordinates} from './routing-point.mjs';
const fail=()=>Object.assign(new Error('GENERATION_INSPECTION_INVALID'),{code:'GENERATION_INSPECTION_INVALID'});
const scalar=x=>x===null||['string','boolean'].includes(typeof x)||typeof x==='number'&&Number.isFinite(x);
function fields(raw,keys){
 return Object.fromEntries(keys.filter(k=>raw!=null&&Object.hasOwn(raw,k)&&scalar(raw[k])).map(k=>[k,raw[k]]));
}
function list(raw,project){
 if(!Array.isArray(raw)){throw fail()}
 return raw.map(item=>project(item));
}
const strings=raw=>list(raw,x=>{
 if(typeof x!=='string'){throw fail()}
 return x;
});
function venue(raw){
 if(!raw){return null}
 return {...fields(raw,['name','pointKind']),address:raw.address?fields(raw.address,['street','city','region','country','postalCode']):null,point:coordinates(raw.point)};
}
function event(raw){
 return {...fields(raw,['name','place','description','startDate','endDate','eventStatus','usableFixedWindow','requiresReview','bookingConfirmed']),
  venue:venue(raw.venue),organizers:reportedOrganizers(raw.organizers),localStart:raw.localStart?fields(raw.localStart,['date','time']):null,localEnd:raw.localEnd?fields(raw.localEnd,['date','time']):null,reportedPrice:raw.reportedPrice?fields(raw.reportedPrice,['amount','currency']):null};
}
function match(raw){
 return {...fields(raw,['basis','matchedName','page','block','excerpt','context','venueOnSameLine','status','scheduleConfirmed']),
  observedTimeTokens:strings(raw.observedTimeTokens),observedDateTokens:strings(raw.observedDateTokens)};
}
function activity(raw){
 return {...fields(raw,['activityId','status']),matchedEvents:list(raw.matchedEvents??[],event),textEvidence:{...fields(raw.textEvidence,['status']),matches:list(raw.textEvidence?.matches??[],match)}};
}
function page(raw,hosts){
 if(approvedURL(raw?.url,hosts)!==raw?.url||!['retrieved','unavailable'].includes(raw?.status)){throw fail()}
 if(raw.status==='unavailable'){return fields(raw,['url','status','reason'])}
 if(typeof raw.sha256!=='string'||!/^[a-f0-9]{64}$/.test(raw.sha256)||!Number.isFinite(Date.parse(raw.retrievedAt))){throw fail()}
 return {...fields(raw,['url','format','retrievedAt','sha256','status']),textExtraction:fields(raw.textExtraction,['status','pageLimit','truncated','blocks']),activities:list(raw.activities,activity)};
}
export function projectInspectionCheckpoint(raw,hosts){
 if(!(hosts instanceof Set)||raw?.status!=='direct_source_inspection'||!Number.isSafeInteger(raw.sourceRequests)||raw.sourceRequests<0||raw.providerRequests!==0||raw.canApprove!==false){throw fail()}
 const pages=list(raw.pages,p=>page(p,hosts));
 if(pages.length!==raw.sourceRequests){throw fail()}
 const skipped=list(raw.skipped,s=>{
  if(s.url!==undefined&&approvedURL(s.url,hosts)!==s.url){throw fail()}
  return fields(s,['url','activityId','reason']);
 });
 return {status:'direct_source_inspection',providerRequests:0,sourceRequests:raw.sourceRequests,canApprove:false,pages,skipped,summary:fields(raw.summary,['retrieved','matchedActivities','textEvidenceActivities','pdfRetrieved','pdfParsed']),note:typeof raw.note==='string'?raw.note:''};
}
