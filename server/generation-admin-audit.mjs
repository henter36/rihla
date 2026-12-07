// Administrative directory holds only audit projections, not owner stores.
const count=n=>{
 if(!Number.isSafeInteger(n)||n<0){throw Error('GENERATION_AUDIT_COUNT_INVALID');}
 return n;
};
const pick=(o,keys)=>o==null?null:Object.fromEntries(keys.map(k=>[k,count(o[k])]));
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
function registrySummary(r){
 if(r==null)return null;
 if(!['configured','not_configured','destination_not_configured','configuration_invalid'].includes(r.status))throw Error('GENERATION_AUDIT_REGISTRY_INVALID');
 return {status:r.status,registered:r.registered==null?null:count(r.registered),consulted:r.consulted==null?null:count(r.consulted)};
}
export function adminAuditProjection(itineraryId,revision,expiresAt,audit){
 if(!uuid(itineraryId)||!Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(expiresAt))throw Error('GENERATION_AUDIT_INVALID');
 return {itineraryId,revision,expiresAt:new Date(expiresAt).toISOString(),sourceRegistry:registrySummary(audit.sourceRegistry),daylight:count(audit.daylight),scheduleGate:pick(audit.scheduleGate,['reviewed','issues','travelerSupplied']),sourceReadiness:pick(audit.sourceReadiness,['total','scoped','corroborated']),routeReadiness:pick(audit.routeReadiness,['reviewed','scheduled']),entranceRoute:pick(audit.entranceRoute,['matched','total']),availabilityConfirmed:false};
}
function qualityCounts(a,{approved,reviewed}){
 const status=a.sourceRegistry?.status;
 return {routeReviewed:Number(reviewed),approved:Number(approved),approvalBlocked:Number(a.scheduleGate.issues>0),scheduled:a.sourceReadiness?.total??a.scheduleGate.reviewed+a.scheduleGate.issues,sourceScoped:a.sourceReadiness?.scoped??0,corroborated:a.sourceReadiness?.corroborated??0,daylight:a.daylight,configured:Number(status==='configured'),notConfigured:Number(['not_configured','destination_not_configured'].includes(status)),invalid:Number(status==='configuration_invalid')};
}
export function createGenerationAuditService({ledger,clock=Date.now}={}){
 const drafts=new Map();let measurementFailed=false;
 function prune(now){for(const [id,d] of drafts)if(Date.parse(d.audit.expiresAt)<=now)drafts.delete(id)}
 return {
  publish({sampleId,createdAt,audit,approved=false,reviewed=false,routeExpiresAt=null}){
   const now=clock();prune(now);
   const clean=adminAuditProjection(audit.itineraryId,audit.revision,Date.parse(audit.expiresAt),audit);
   if(Date.parse(clean.expiresAt)<=now)return;
   const previous=drafts.get(clean.itineraryId);
   if(previous&&previous.sampleId!==sampleId)throw Error('GENERATION_AUDIT_ID_CONFLICT');
   drafts.set(clean.itineraryId,{audit:clean,sampleId,routeExpiresAt});
   try{
    if(!ledger)throw Error('GENERATION_QUALITY_UNAVAILABLE');
    ledger.record(sampleId,createdAt,qualityCounts(clean,{approved,reviewed}),now);
   }catch{measurementFailed=true}
  },
  measurementFailed(){measurementFailed=true},
  read(id){
   const now=clock();prune(now);const d=drafts.get(id);
   if(!d)return null;
   const audit=structuredClone(d.audit);
   if(d.routeExpiresAt===null||!Number.isFinite(d.routeExpiresAt)||d.routeExpiresAt<=now){audit.routeReadiness=null;audit.entranceRoute=null}
   return audit;
  },
  quality(range){
   if(!ledger||measurementFailed)throw Error('GENERATION_QUALITY_UNAVAILABLE');
   return ledger.summarize(range,clock());
  }
 };
}
