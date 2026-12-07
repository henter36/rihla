// Preserve only structured inspection evidence in the ephemeral generation
// context. Never keep full page bodies or persist provider journals here.
import {finalVerificationAudit} from './research-final-verification.mjs';
function eventEvidence(e){
 return {name:e.name,place:e.place,usableFixedWindow:e.usableFixedWindow,eventStatus:e.eventStatus,localStart:e.localStart,localEnd:e.localEnd,organizers:e.organizers??[]};
}
export function generationVerificationContext(state){
 const pages=['inspect_primary','inspect_supplement','inspect_critical'].flatMap(k=>state.stages?.[k]?.value?.pages??[]).filter(p=>p.status==='retrieved').map(p=>({url:p.url,status:p.status,sha256:p.sha256,retrievedAt:p.retrievedAt,activities:(p.activities??[]).map(a=>({activityId:a.activityId,matchedEvents:(a.matchedEvents??[]).map(eventEvidence)}))}));
 return {inspection:{pages},registry:state.sourceRegistry,destination:state.input.destination,hosts:new Set(state.hosts)};
}
export function generationSourceReadiness(trip,records,context){
 if(!context)return null;
 return finalVerificationAudit({activities:records,preview:{trip}},context);
}
export function sourceReadinessSummary(audit){
 if(!audit)return null;
 const research=audit.stops.filter(s=>s.status!=='traveler_supplied');
 return {total:research.length,scoped:research.filter(s=>s.registeredPrimarySourceCount>0||s.organizerClaims?.length).length,corroborated:research.filter(s=>s.corroboratedOrganizers?.length).length};
}
