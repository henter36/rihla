import {MAX_SOURCE_REQUESTS} from './research-source-budget.mjs';
// A source observation is not organizer authority or ticket availability.
import {createHash} from 'node:crypto';
import {coordinates} from './routing-point.mjs';
const text=(s,n=500)=>typeof s==='string'&&s.trim().length>0&&s.length<=n;
const norm=s=>String(s??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const id=(kind,...p)=>kind+':'+createHash('sha256').update(JSON.stringify(p)).digest('hex');
function url(raw){try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port)return null;u.hash='';for(const k of [...u.searchParams.keys()])if(/^utm_/i.test(k))u.searchParams.delete(k);return u.href}catch{return null}}
const field=s=>text(s)?s.trim():null;
const alias=s=>{const m=/^(.+?)\s+\(([\p{Script=Arabic}][^()]*)\)$/u.exec(s);return m&&m[1].length>=8&&!/[\/|]/.test(m[1])?m[1]:s};
const dateOK=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const minute=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x)?Number(x.slice(0,2))*60+Number(x.slice(3)):null;
export function structuredVenue(location){
 if(!location||typeof location!=='object'||Array.isArray(location)||!text(location.name))return null;
 const a=location.address;
 const address=a&&typeof a==='object'&&!Array.isArray(a)?{street:field(a.streetAddress),city:field(a.addressLocality),region:field(a.addressRegion),country:field(typeof a.addressCountry==='string'?a.addressCountry:a.addressCountry?.name),postalCode:field(a.postalCode)}:null;
 // JSON-LD geo may contain numbers or strict decimal strings. Reject
 // booleans, whitespace, scientific notation and incomplete pairs.
 const number=x=>typeof x==='number'?x:typeof x==='string'&&/^-?\d{1,3}(?:\.\d{1,15})?$/.test(x)?Number(x):null;
 const point=coordinates({latitude:number(location.geo?.latitude),longitude:number(location.geo?.longitude)});
 return {name:location.name,address,point,pointKind:point?'published_location_not_verified_entrance':null};
}
export function activityIdentity(card,input,inspection){
 const report=inspection?.result??inspection,zone=input.planning?.zone??null;
 const allowed=new Set([...(card.sources??[]),...(card.sourceReview?.observations??[]).filter(o=>!/\n\s*(?:Notes\s*(?:\/|:)|If you want|Important notes|ملاحظات مهمة)/i.test(o.evidence??'')).flatMap(o=>o.sources??[])].map(s=>url(s.url)).filter(Boolean));
 const original=alias(card.name);
 const sessions=new Map(),venues=new Map(),issues=new Set();
 for(const page of (report?.pages??[]).slice(0,MAX_SOURCE_REQUESTS)){
  const sourceUrl=url(page.url);
  if(page.status!=='retrieved'||!sourceUrl||!allowed.has(sourceUrl))continue;
  for(const result of (page.activities??[]).filter(a=>a.activityId===card.id)){
   for(const e of (result.matchedEvents??[]).slice(0,10)){
    if(norm(e.name)!==norm(original)&&norm(e.name)!==norm(card.name)||norm(e.place)!==norm(card.place))continue;
    const provenance={url:sourceUrl,retrievedAt:field(page.retrievedAt),authority:'not_established',sha256:field(page.sha256)};
    const v=e.venue;
    if(v&&norm(v.name)===norm(card.place)){
     const address=v.address&&typeof v.address==='object'?Object.fromEntries(['street','city','region','country','postalCode'].map(k=>[k,field(v.address[k])])):null;
     const point=coordinates(v.point);
     const vid=id('venue-observation',input.destination,norm(v.name),address,point);
     if(!venues.has(vid))venues.set(vid,{id:vid,name:v.name,address,point,pointKind:point?'published_location_not_verified_entrance':null,sources:[]});
     const target=venues.get(vid);if(!target.sources.some(s=>s.url===sourceUrl))target.sources.push(provenance);
    }
    const start=e.localStart,end=e.localEnd;
    if(!dateOK(start?.date)||!dateOK(end?.date)||start.date!==end.date||start.date<input.startDate||start.date>input.endDate||minute(start.time)===null||minute(end.time)===null||minute(end.time)<=minute(start.time))continue;
    const cancelled=['EventCancelled','EventPostponed','EventRescheduled','EventMovedOnline'].includes(e.eventStatus);
    const sid=id('session',input.destination,original,card.place,zone,start.date,start.time,end.time);
    if(!sessions.has(sid))sessions.set(sid,{id:sid,date:start.date,zone,start:start.time,end:end.time,durationMinutes:minute(end.time)-minute(start.time),status:'source_session_candidate',sources:[],states:[],reportedPrices:[],availabilityConfirmed:false});
    const s=sessions.get(sid);s.sources.push(provenance);
    const state=cancelled?'unavailable_reported':e.usableFixedWindow===true?'published_window':'unresolved';
    if(!s.states.includes(state))s.states.push(state);
    if(e.reportedPrice&&/^[A-Z]{3}$/.test(e.reportedPrice.currency??'')&&/^\d+(?:\.\d{1,2})?$/.test(e.reportedPrice.amount??'')){
     if(!s.reportedPrices.some(x=>JSON.stringify(x)===JSON.stringify(e.reportedPrice)))s.reportedPrices.push(e.reportedPrice);
    }
   }
  }
 }
 for(const s of sessions.values()){
  if(s.states.includes('unavailable_reported')){s.status=s.states.length>1?'conflicting_session_evidence':'session_unavailable_reported';issues.add('STRUCTURED_SESSION_CLOSURE_REVIEW');}
  if(s.reportedPrices.length>1)issues.add('SESSION_PRICE_CONFLICT');
 }
 const list=[...venues.values()],points=new Set(list.filter(v=>v.point).map(v=>JSON.stringify(v.point)));
 if(points.size>1)issues.add('VENUE_POINT_CONFLICT');
 const locations=list.filter(v=>v.address?.city&&v.address?.country);
 if(new Set(locations.map(v=>JSON.stringify([norm(v.address.city),norm(v.address.country)]))).size>1)issues.add('VENUE_LOCALITY_CONFLICT');
 // No point is auto-selected: the source's authority and exact entrance
 // must be checked by the operator/traveler.
 return {activityId:card.id,originalName:original,name:card.name,venueId:id('venue-candidate',input.destination,card.place,card.id),venueName:card.place,destination:input.destination,zone,sessions:[...sessions.values()],venueObservations:list,issues:[...issues],locationStatus:points.size>1||issues.has('VENUE_LOCALITY_CONFLICT')?'ambiguous':points.size===1?'published_point_review_required':'location_matching_required',availabilityConfirmed:false};
}
export function venueSelectionTemplate(saved){
 const result=saved?.result,trip=result?.preview?.trip;
 if(!trip||!Array.isArray(result.activities))throw Error('INVALID_VENUE_DRAFT');
 return {tripId:trip.id,baseRevision:trip.revision,activities:result.activities.map(a=>({activityId:a.id,name:a.identity?.originalName??a.name,place:a.place,city:null,country:null,locationStatus:a.identity?.locationStatus??'location_matching_required',publishedPoints:(a.identity?.venueObservations??[]).filter(v=>v.point),selectedPoint:null,confirmed:false,basis:''})),note:'الموقع المنشور مرشح للمراجعة، لا اختيار تلقائي. أكد نقطة الوصول الملائمة أو ابحث بالاسم المحلي والمدينة والدولة؛ لا تخلط دليل المكان بانعقاد الجلسة.'};
}
export function venueSearchQuery(entry,city,country){
 if(!text(entry?.place,240)||!text(city,100)||!text(country,100))throw Error('VENUE_CITY_COUNTRY_REQUIRED');
 const q=[entry.place,city,country].join(', ');if(q.length>400)throw Error('VENUE_QUERY_TOO_LONG');return q;
}
