// #401: use an explicitly published access point, never a venue centroid.
// The direct observations must be current, mutually consistent, from the
// same inspected source, and registered as organizer/local institution.
import {coordinates} from './routing-point.mjs';
import {reportedAccessBlocks} from './research-place-access.mjs';
import {registeredSourceScope} from './research-source-coverage.mjs';
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
const key=p=>JSON.stringify([p.dayId,p.stopId,p.label]);
const pointKey=p=>JSON.stringify(coordinates(p));
function eligibleField(f){
 return f.sourcePeriodYear===null&&typeof f.sha256==='string'&&/^[a-f0-9]{64}$/.test(f.sha256)&&typeof f.retrievedAt==='string'&&Number.isFinite(Date.parse(f.retrievedAt));
}
function sameSource(a,b){
 return a.url===b.url&&a.sha256===b.sha256&&a.retrievedAt===b.retrievedAt;
}
function trustedField(f,record,context){
 if(!eligibleField(f)||!['organizers','local_institutions'].includes(registeredSourceScope(context.registry,context.destination,f.url)?.category))return false;
 return context.inspection?.pages?.some(p=>p.status==='retrieved'&&sameSource(p,f)&&p.activities?.some(a=>a.activityId===record.id));
}
function accessPoint(record,context,date){
 if(record.status!=='tentative_review_window'||record.issues?.length||record.identity?.issues?.some(i=>['VENUE_POINT_CONFLICT','VENUE_LOCALITY_CONFLICT'].includes(i))||record.sourceReview?.identityReviewRequired||record.sourceReview?.conflicts?.length)return null;
 const fields=(record.fields??[]).filter(f=>eligibleField(f));
 if(record.sourceReview?.excludedDates?.includes(date)||reportedAccessBlocks(fields,date)||fields.some(f=>f.field==='placeAccess'&&f.value==='restricted_access_reported'))return null;
 const points=fields.filter(f=>f.field==='reportedAccessCoordinates'&&coordinates(f.value)&&norm(f.value.name)&&norm(f.value.name)!==norm(record.place));
 if(!points.length||new Set(points.map(f=>JSON.stringify([norm(f.value.name),pointKey(f.value)]))).size!==1)return null;
 const matching=points.find(f=>trustedField(f,record,context)&&fields.some(a=>a.field==='placeAccess'&&a.value==='public_access_reported'&&sameSource(a,f)));
 return matching?coordinates(matching.value):null;
}
export function publishedAccessPoints(preview,records,context){
 if(!context?.registry||context.destination!==preview.trip.destination)return [];
 const byId=new Map(records.map(r=>[r.id,r])),out=[];
 for(const day of preview.model.days){
  for(const item of day.items.filter(i=>i.kind==='activity')){
   const record=byId.get(item.activityId);
   if(!record||norm(record.name)!==norm(item.title)||norm(record.place)!==norm(item.place))continue;
   const point=accessPoint(record,context,day.date);
   if(point)out.push({dayId:day.id,stopId:item.id,label:item.place,point});
  }
 }
 return out;
}
export function accessPointIndex(rows){
 return new Map(rows.map(row=>[key(row),row.point]));
}
