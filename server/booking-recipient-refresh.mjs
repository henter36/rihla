// One bounded refresh pass for a trusted worker. No scheduling, traveler
// data, provider transport, or implicit initial recipient approval.
import {researchBookingContacts} from './booking-contact-research.mjs';
function planMatches(candidate,plan){
 return plan?.binding?.id===candidate.id&&plan.binding.serviceId===candidate.serviceId&&plan.identity?.name===plan.binding.venueName&&plan.officialHosts instanceof Set;
}
async function refreshOne(candidate,{registry,loadPlan,researcher,researchOptions,withinMs,leaseMs,cooldownMs}){
 const token=registry.claimRefresh({...candidate,expectedRevision:candidate.revision,withinMs,leaseMs,cooldownMs});
 if(!token){return 'skipped'}
 try{
  const plan=await loadPlan(candidate.id,candidate.serviceId);
  if(!planMatches(candidate,plan)){return 'plan_unavailable'}
  const research=await researcher({...researchOptions,identity:plan.identity,officialHosts:plan.officialHosts,authorityHosts:plan.authorityHosts??new Set(),rootUrls:plan.rootUrls??[],directoryUrls:plan.directoryUrls??[],fields:['email'],requireReservationEmail:true,language:plan.binding.language??null});
  const result=registry.recordResearch({binding:plan.binding,research,officialHosts:plan.officialHosts,expectedRevision:candidate.revision,maxAgeMs:plan.maxAgeMs,refreshToken:token});
  return result.reason;
 }catch(e){return ['BOOKING_DIRECTORY_STALE','BOOKING_DIRECTORY_REFRESH_CLAIM_LOST'].includes(e?.code)?'stale':'refresh_failed'}
 finally{registry.finishRefresh({...candidate,token,cooldownMs})}
}
export async function refreshBookingRecipients({registry,loadPlan,researcher=researchBookingContacts,researchOptions={},withinMs=7*86400000,limit=25,leaseMs=10*60000,cooldownMs=6*3600000}={}){
 if(typeof registry?.claimRefresh!=='function'||typeof loadPlan!=='function'||typeof researcher!=='function'){throw new Error('BOOKING_REFRESH_CONFIG_INVALID')}
 const options={registry,loadPlan,researcher,researchOptions,withinMs,leaseMs,cooldownMs},items=[];
 for(const candidate of registry.listRefreshCandidates({withinMs,limit})){
  const outcome=await refreshOne(candidate,options);
  items.push({id:candidate.id,serviceId:candidate.serviceId,outcome});
 }
 return {items};
}
