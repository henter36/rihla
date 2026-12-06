// Bind the entrance used for daylight calculation to the selected route endpoint.
// Neither published coordinates nor an exact route match prove actual access.
import {coordinates} from './routing-point.mjs';
import {minute} from './research-calendar.mjs';
function matchesWindow(day,stop,record){
 const w=record.planningWindows?.[day.date],lo=minute(w?.start),hi=minute(w?.end);
 return record.name===stop.title&&record.place===stop.place&&record.status==='tentative_review_window'&&!record.issues?.length&&
  !record.sourceReview?.identityReviewRequired&&!record.sourceReview?.conflicts?.length&&
  record.sourceReview?.eligibleDates?.includes(day.date)&&!record.sourceReview?.excludedDates?.includes(day.date)&&
  lo!==null&&hi!==null&&stop.start>=lo&&stop.start+stop.duration<=hi;
}
function matchesPoint(expected,selected){
 const a=coordinates(expected),b=coordinates(selected?.point);
 return !!a&&!!b&&selected.confirmed===true&&!selected.placeId&&a.latitude===b.latitude&&a.longitude===b.longitude;
}
export function entranceSelectionAudit(preview,records,selection){
 const byId=new Map(records.filter(c=>c.planningWindowBasis==='daylight_estimate').map(c=>[c.id,c]));
 const rows=[];
 for(const day of preview.trip.days){
  const modelDay=preview.model.days.find(d=>d.id===day.id);
  const selected=Array.isArray(selection?.days)?selection.days.find(d=>d?.dayId===day.id):null;
  for(const stop of day.activities){
   const c=byId.get(stop.id);if(!c)continue;
   const item=modelDay?.items.find(i=>i.activityId===stop.id&&i.kind==='activity');
   const endpoint=Array.isArray(selected?.stops)&&item?selected.stops.find(s=>s?.id===item.id&&s.label===stop.place):null;
   rows.push({dayId:day.id,activityId:stop.id,windowMatches:!!matchesWindow(day,stop,c),entranceMatches:matchesPoint(c.planningEntrance,endpoint)});
  }
 }
 return rows;
}
export function entranceRouteNote(rows,routeAudit){
 if(!rows.length)return '';
 const reviewed=new Set(routeAudit.rows.filter(r=>r.routeStatus==='adjacent_routes_estimate_reviewed').map(r=>JSON.stringify([r.dayId,r.activityId])));
 const matched=rows.filter(r=>r.windowMatches&&r.entranceMatches&&reviewed.has(JSON.stringify([r.dayId,r.activityId]))).length;
 return ' زيارات النهار: طابق المسار المدخل المنشور ونافذة الزيارة في '+matched+' من '+rows.length+' زيارة؛ البقية لم يثبت تطابقها مع المدخل والنافذة. لا ضمان للإتاحة الفعلية.';
}
