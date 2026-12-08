// Return origin is a read-only candidate, not a route or a booking.
import {coordinates} from './routing-point.mjs';
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
const label=x=>typeof x==='string'&&x.trim().length>0&&x.length<=300;
function point(name,source,placeId=null){
 return {label:name,source,placeId};
}
function linkedLodging(trip,items,day){
 const matches=items.filter(i=>i?.status==='linked'&&i.review?.state==='user_confirmed'&&i.review.tripId===trip.id&&i.reportedState==='reported_confirmed'&&i.extracted?.kind==='lodging'&&label(i.extracted.title)&&i.extracted.startDate<=day.date&&i.extracted.endDate>=day.date);
 // A matching cancellation is evidence of uncertainty, not permission
 // to alter the itinerary or declare another stay to be confirmed.
 const active=matches.filter(i=>!items.some(j=>j?.reportedState==='reported_cancelled'&&j.extracted?.kind==='lodging'&&['title','city','startDate','endDate'].every(k=>j.extracted[k]===i.extracted[k])));
 return {ambiguous:matches.length!==active.length||new Set(active.map(i=>i.extracted.title)).size>1,stay:active[0]?.extracted??null};
}
function matchingPlace(day,name,saved){
 const ids=new Set(saved.filter(r=>r.dayId===day.id&&['$start','$end'].includes(r.stopId)&&r.label===name&&validId(r.placeId)&&day[r.stopId==='$start'?'startPlace':'endPlace']===name).map(r=>r.placeId));
 return ids.size===1?[...ids][0]:null;
}
function lodgingOrigin(trip,items,saved){
 const day=trip.days.at(-1);
 if(!day)return null;
 const {ambiguous,stay}=linkedLodging(trip,items,day);
 if(ambiguous)return null;
 if(stay)return {point:point(stay.title,'confirmed_linked_lodging',matchingPlace(day,stay.title,saved))};
 const planned=trip.lodgingPlan?.stays?.at(-1);
 if(planned?.checkOutDate===day.date&&label(planned.place)){
  return {point:point(planned.place,'planned_lodging',matchingPlace(day,planned.place,saved))};
 }
 return label(day.endPlace)?{point:point(day.endPlace,'day_base',matchingPlace(day,day.endPlace,saved))}:null;
}
// items and saved are owner-scoped reads, not request fields. selected is
// a server-resolved place matching the explicitly requested ID. Coordinates
// remain in the internal route input, never in the public point.
export function returnOrigin(trip,{choice={kind:'last_lodging'},items=[],saved=[],selected=null}={}){
 if(choice.kind==='last_lodging')return lodgingOrigin(trip,items,saved);
 if(choice.kind==='selected_place'&&selected!==null&&validId(choice.placeId)&&selected.placeId===choice.placeId&&label(selected.label)){
  return {point:point(selected.label,'selected_place',choice.placeId)};
 }
 if(choice.kind==='current_location'&&choice.locationConsent===true){
  const location=coordinates(choice);
  if(location)return {point:point('موقعي الحالي','current_location'),location};
 }
 return null;
}
