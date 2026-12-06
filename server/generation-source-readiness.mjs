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
export function sourceReadinessNote(audit){
 if(!audit)return '';
 const research=audit.stops.filter(s=>s.status!=='traveler_supplied');
 if(!research.length)return '';
 const scoped=research.filter(s=>s.registeredPrimarySourceCount>0||s.organizerClaims?.length).length;
 const corroborated=research.filter(s=>s.corroboratedOrganizers?.length).length;
 return ' تدقيق مصادر النسخة الحالية: '+scoped+' من '+research.length+' محطة بحثية لها أدلة من مصدر مسجل ذي صلة، و'+corroborated+' جلسة لها تصريح منظم تؤيده جهة محلية مسجلة أخرى؛ لا يثبت ذلك استقلال الناشر أو الإتاحة الفعلية.';
}
