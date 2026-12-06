// Read-time prefill only. Never create a trip or assert a reservation.
// The current contract needs two dates and a duration for every fixed item.
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const label=(value,max)=>typeof value==='string'&&value.length>0&&value.length<=max&&value.trim()===value;
const critical=['kind','city','startDate','endDate'];
function complete(extracted){
 if(!extracted||!['lodging','flight'].includes(extracted.kind)){return false}
 if(!label(extracted.city,120)||!date(extracted.startDate)||!date(extracted.endDate)){return false}
 if(!Array.isArray(extracted.unverifiedFields)||critical.some(field=>extracted.unverifiedFields.includes(field))){return false}
 if(extracted.kind==='lodging'){return extracted.endDate>extracted.startDate&&label(extracted.title,200)&&!extracted.unverifiedFields.includes('title')}
 return extracted.endDate>=extracted.startDate;
}
function conflicts(windows,start,end){
 return windows.some(w=>!date(w.startDate)||!date(w.endDate)||w.endDate<w.startDate||w.startDate<=end&&w.endDate>=start);
}
function sameFacts(a,b){
 return ['kind','title','city','startDate','endDate','from','to'].every(key=>a?.[key]===b?.[key]);
}
export function bookingTripSuggestion(item,{tripId=null,windows=[],items=[],now=Date.now()}={}){
 if(tripId!==null||item?.status!=='pending_link'||item.reportedState!=='reported_confirmed'){return null}
 const e=item.extracted;
 if(!complete(e)||!Number.isSafeInteger(now)||now<0||now>8640000000000000){return null}
 const today=new Date(now).toISOString().slice(0,10);
 if(e.endDate<today||conflicts(windows,e.startDate,e.endDate)){return null}
 // A matching cancellation in the same owner's preview list is enough to
 // withhold the suggestion, not enough to cancel or mutate any reservation.
 if(items.some(({item:other})=>other?.reportedState==='reported_cancelled'&&sameFacts(other.extracted,e))){return null}
 return {destination:e.city,startDate:e.startDate,endDate:e.endDate,
  basePlace:e.kind==='lodging'?e.title:null,zone:null,fixed:[]};
}
