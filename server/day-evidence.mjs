// Read-only UI projection. A legacy route is an estimate, not a fresh
// provider measurement; source retrieval is not independent verification.
import {assess} from '../core/dist/engine.js';
import {applyReviewedBookingPolicies} from './reviewed-booking-policy.mjs';
import {applyCurrentRouteEvidence} from './current-route-evidence.mjs';
function linkedServices(model) {
  return new Set(model.bookings.flatMap(b=>b.services.filter(s=>s.status==='imported_confirmation'&&['legacy_provider_reported','user_reported'].includes(s.evidence)).map(s=>s.id)));
}
function transitionEstimate(item,legacy) {
  const minutes=new Set(item.legacyRouteIds.map(id=>legacy.get(id)).filter(r=>r?.mode===item.mode&&Number.isSafeInteger(r.minutes)&&r.minutes>=0).map(r=>r.minutes));
  if (minutes.size===1) {
    return {minutes:[...minutes][0],evidence:'estimate'};
  }
  return {minutes:null,evidence:'none'};
}
function enrichItem(item,legacy,linked) {
  const common={...item,sourceRefs:[...item.sourceIds],verifiedAt:null};
  if (item.kind==='transition') {
    return {...common,...transitionEstimate(item,legacy)};
  }
  if (item.kind==='activity'||item.kind==='booking') {
    const bookingState=item.bookingId&&linked.has(item.serviceId)?'confirmed':'unknown';
    return {...common,bookingState};
  }
  return common;
}
function dayFeasibility(day,issues) {
  const reasons=issues.filter(i=>i.day===day.id&&i.blocking&&i.code!=='ROUTE_UNVERIFIED').map(i=>({code:i.code,text:i.message}));
  if (day.items.some(i=>i.kind==='transition')) {
    reasons.push({code:'CURRENT_ROUTE_EVIDENCE_MISSING',text:'لم تُحفظ تقديرات حديثة للمسارات؛ لا يمكن حساب هامش الوصول أو جهد المشي بثقة.'});
  }
  if (!day.items.some(i=>i.kind==='activity'||i.kind==='booking')) {
    reasons.push({code:'DAY_EMPTY',text:'لا توجد زيارات مجدولة.'});
  }
  return {score:null,reasons};
}
export function enrichDayEvidence(model,trip,{reviewedBookingPolicies=[],routeObservations=[],walkBudgetKm=null,now=Date.now()}={}) {
  const legacy=new Map(model.legacyRoutes.map(r=>[r.id,r]));
  const linked=linkedServices(model),issues=assess({...trip,routes:[]});
  const projected={...model,days:model.days.map(day=>({...day,items:day.items.map(item=>enrichItem(item,legacy,linked)),feasibility:dayFeasibility(day,issues)}))};
  return applyCurrentRouteEvidence(applyReviewedBookingPolicies(projected,trip,reviewedBookingPolicies,now),trip,{records:routeObservations,walkBudgetKm,now});
}
