// Coverage of recorded reservations, not proof of absence at a provider.
// Lodging plans and tentative email previews never count as confirmed stays.
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
function localDate(now,zone){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const value=type=>parts.find(p=>p.type===type)?.value;
 return value('year')+'-'+value('month')+'-'+value('day');
}
function confirmed(item){
 return item?.status==='linked'&&item.review?.state==='user_confirmed'&&item.reportedState!=='reported_cancelled'&&item.extracted;
}
function stay(item){
 const e=confirmed(item);
 if(!e||e.kind!=='lodging'||!date(e.startDate)||!date(e.endDate)||e.startDate>=e.endDate){return null}
 // The owner explicitly accepted the displayed dates. Preserve the original
 // extraction uncertainty for audit; do not rewrite it as provider evidence.
 return e;
}
function lodgingGaps(trip,items,days,now,required){
 const nights=days.slice(0,-1).filter(d=>d.date>=localDate(now,d.zone));
 const stays=items.map(stay).filter(Boolean);
 const needed=required||!!trip.lodgingPlan||stays.length>0||items.some(i=>confirmed(i)?.kind==='flight');
 if(!needed||!nights.length){return []}
 const missing=nights.filter(d=>!stays.some(s=>s.startDate<=d.date&&d.date<s.endDate));
 if(!missing.length){return []}
 if(missing.length===nights.length){return [{id:'gap-lodging',kind:'lodging_missing',dayIds:missing.map(d=>d.id),detail:'لا يوجد حجز مبيت معتمد يغطي الليالي المتبقية في سجل الرحلة؛ قد تكون لديك حجوزات خارج التطبيق.',options:[]}]}
 return missing.map(d=>({id:'gap-night:'+d.id,kind:'night_without_lodging',dayIds:[d.id],detail:'ليلة '+d.date+' لا يغطيها حجز مبيت معتمد في سجل الرحلة.',options:[]}));
}
function transportGap(day,kind,required,covered,now){
 if(!required||covered||day.date<localDate(now,day.zone)){return []}
 const label=kind==='arrival_missing'?'الوصول':'المغادرة';
 return [{id:'gap-'+kind,kind,dayIds:[day.id],detail:'لا يوجد حجز '+label+' مسجل في الرحلة؛ تحقق من وسيلة التنقل التي اخترتها.',options:[]}];
}
// Transport flags are trusted, explicit facts from the caller, not inferred
// from a generic flight record or a city name. No travel mode is mandatory.
export function detectTripGaps(trip,{items=[],requiresLodging=false,transport={},now=Date.now()}={}){
 const days=trip.days;
 if(!days.length){return {tripId:trip.id,checkedAt:new Date(now).toISOString(),items:[]}}
 return {tripId:trip.id,checkedAt:new Date(now).toISOString(),items:[
  ...lodgingGaps(trip,items,days,now,requiresLodging===true),
  ...transportGap(days[0],'arrival_missing',transport.requiresArrival===true,transport.arrivalRecorded===true,now),
  ...transportGap(days.at(-1),'departure_missing',transport.requiresDeparture===true,transport.departureRecorded===true,now)
 ]};
}
