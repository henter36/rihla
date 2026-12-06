// Request-local, trusted route observations only. Do not persist or reuse
// provider response content. A score measures schedule margins and transfer
// walking against an explicit budget, not overall safety or opening hours.
import {localInstant} from './research-transport.mjs';
export const FEASIBILITY_POLICY=Object.freeze({maxAgeMs:600000,targetMarginMinutes:10});
const integer=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const time=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const reason=(code,text)=>({code,text});
function current(r,trip,day,item,now){
 if(!r||r.tripId!==trip.id||r.revision!==trip.revision||r.dayId!==day.id||r.date!==day.date||r.zone!==day.zone||r.transitionId!==item.id||r.from!==item.from||r.to!==item.to||r.mode!==item.mode||r.departure!==item.earliestDeparture||r.deadline!==item.arrivalDeadline){return false}
 if(!['provider','estimate'].includes(r.evidence)||!time(r.checkedAt)||!time(r.expiresAt)){return false}
 const at=Date.parse(r.checkedAt),end=Date.parse(r.expiresAt);
 if(at>now||end<=now||end-at>FEASIBILITY_POLICY.maxAgeMs){return false}
 // Departure must still be in the future; no historical or active-origin claims.
 if(!time(r.departureTime)||Date.parse(r.departureTime)<=now){return false}
 try{
  if(Date.parse(r.departureTime)!==Date.parse(localInstant(day.date,r.departure,day.zone))){return false}
 }catch{return false}
 return integer(r.minutes,0,1440)&&integer(r.arrival,r.departure,1440)&&r.arrival>=r.departure+r.minutes&&integer(r.walkMeters,0,1000000);
}
function projectLeg(item,day,trip,records,now){
 if(item.kind!=='transition'||['historical_transition_not_rechecked','current_origin_reconfirmation_required'].includes(item.status)){return {item,observation:null}}
 const matches=records.filter(r=>current(r,trip,day,item,now));
 if(matches.length!==1){return {item,observation:null}}
 const r=matches[0];
 return {item:{...item,minutes:r.minutes,evidence:r.evidence,verifiedAt:r.checkedAt},observation:r};
}
function scoreNoTransfers(day,walkBudgetKm){
 const reasons=day.feasibility.reasons.filter(r=>!['WALK_BUDGET_UNKNOWN','MEASURED_TRANSFERS_ONLY'].includes(r.code));
 if(!day.items.some(i=>i.kind==='activity'||i.kind==='booking')){return {score:null,reasons}}
 if(reasons.some(r=>['DAY_CONTINUITY','ARRIVAL_CONFLICT','OVERLAP','WINDOW_CONFLICT','DAY_END'].includes(r.code))){return {score:0,reasons}}
 if(!Number.isFinite(walkBudgetKm)||walkBudgetKm<0){
  reasons.push(reason('WALK_BUDGET_UNKNOWN','لم يُحدد حد المشي اليومي.'));
  return {score:null,reasons};
 }
 reasons.push(reason('MEASURED_TRANSFERS_ONLY','الدرجة تخص الانتقالات فقط؛ لا تشمل المشي داخل المكان أو ساعات العمل.'));
 return {score:100,reasons};
}
function scoreDay(day,legs,walkBudgetKm){
 const reasons=day.feasibility.reasons.filter(r=>r.code!=='CURRENT_ROUTE_EVIDENCE_MISSING');
 const blocking=reasons.some(r=>['DAY_CONTINUITY','ARRIVAL_CONFLICT','OVERLAP','WINDOW_CONFLICT','DAY_END'].includes(r.code));
 const complete=legs.length>0&&legs.every(l=>l.observation);
 if(!complete){
  reasons.push(reason('CURRENT_ROUTE_EVIDENCE_MISSING','بعض الانتقالات لا تملك قياسًا حديثًا مطابقًا للجدول؛ لا يمكن حساب الدرجة.'));
  return {score:null,reasons};
 }
 const minMargin=Math.min(...legs.map(l=>l.observation.deadline-l.observation.arrival));
 const walkMeters=legs.reduce((n,l)=>n+l.observation.walkMeters,0);
 if(minMargin<0){reasons.push(reason('MEASURED_ARRIVAL_CONFLICT','تقدير الانتقال يتجاوز موعد الوصول المحدد.'))}
 if(blocking||minMargin<0){return {score:0,reasons}}
 if(!day.items.some(i=>i.kind==='activity'||i.kind==='booking')){return {score:null,reasons}}
 if(!Number.isFinite(walkBudgetKm)||walkBudgetKm<0){
  reasons.push(reason('WALK_BUDGET_UNKNOWN','لم يُحدد حد المشي اليومي؛ لا تحسب درجة الملاءمة دون هذا القيد.'));
  return {score:null,reasons};
 }
 const budgetMeters=walkBudgetKm*1000;
 if(walkMeters>budgetMeters){
  reasons.push(reason('TRANSFER_WALK_BUDGET_EXCEEDED','المشي أثناء التنقلات يتجاوز الحد اليومي المحدد، دون احتساب المشي داخل المواقع.'));
  return {score:0,reasons};
 }
 if(minMargin<FEASIBILITY_POLICY.targetMarginMinutes){
  reasons.push(reason('NARROW_ARRIVAL_MARGIN','هامش الوصول لبعض الانتقالات أقل من عشر دقائق.'));
 }
 // 70% minimum arrival reserve; 30% remaining walking allowance.
 const margin=Math.min(1,minMargin/FEASIBILITY_POLICY.targetMarginMinutes);
 const walking=budgetMeters===0?1:1-walkMeters/budgetMeters;
 reasons.push(reason('MEASURED_TRANSFERS_ONLY','الدرجة تقدير تخطيطي للانتقالات وهوامش الوصول، لا تشمل المشي داخل المواقع أو تأكيد ساعات العمل.'));
 return {score:Math.round(70*margin+30*walking),reasons};
}
export function applyCurrentRouteEvidence(model,trip,{records=[],walkBudgetKm=null,now=Date.now()}={}){
 if(!Array.isArray(records)||records.length>500||!Number.isFinite(now)){return model}
 const hasNoTransfers=day=>!day.items.some(item=>item.kind==='transition')&&day.feasibility.reasons.some(r=>r.code==='CONFIRMED_NO_TRANSFERS');
 if(!records.length&&!model.days.some(hasNoTransfers)){return model}
 return {...model,days:model.days.map(day=>{
  if(hasNoTransfers(day)){return {...day,feasibility:scoreNoTransfers(day,walkBudgetKm)}}
  if(!records.length){return day}
  const rows=day.items.map(item=>projectLeg(item,day,trip,records,now));
  const legs=rows.filter(r=>r.item.kind==='transition'),items=rows.map(r=>r.item);
  return {...day,items,feasibility:scoreDay(day,legs,walkBudgetKm)};
 })};
}
