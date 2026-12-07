// Retain only structured public-source inspection facts. A restored draft
// must not inherit a changed registry's authority or an obsolete host list.
import {createHash} from 'node:crypto';
import {approvedURL} from './research-source-inspection.mjs';
import {validateSourceRegistry} from './research-source-coverage.mjs';
import {reportedOrganizers} from './research-organizer-evidence.mjs';
const array=x=>Array.isArray(x)?x:[];
const pick=(x,keys)=>Object.fromEntries(keys.filter(k=>x!=null&&Object.hasOwn(x,k)).map(k=>[k,x[k]]));
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const hostList=x=>[...new Set(array(x).filter(h=>typeof h==='string'&&/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(h)).map(h=>h.toLowerCase()))].sort((a,b)=>a.localeCompare(b));
function registryFingerprint(registry,destination){
 if(!registry)return null;
 return createHash('sha256').update(JSON.stringify(validateSourceRegistry(registry,destination))).digest('hex');
}
function eventForStorage(event){
 return {...pick(event,['name','place','usableFixedWindow','eventStatus']),localStart:pick(event.localStart,['date','time']),localEnd:pick(event.localEnd,['date','time']),organizers:reportedOrganizers(event.organizers)};
}
function pageForStorage(page,hosts,ids){
 const url=approvedURL(page?.url,hosts);
 if(!url||page.status!=='retrieved'||!digest(page.sha256)||!stamp(page.retrievedAt))return null;
 const activities=array(page.activities).filter(a=>ids.has(a?.activityId)).map(a=>({activityId:a.activityId,matchedEvents:array(a.matchedEvents).map(eventForStorage)}));
 if(!activities.length)return null;
 return {url,status:'retrieved',sha256:page.sha256,retrievedAt:page.retrievedAt,activities};
}
export function normalizeVerificationSnapshot(raw,destination,records){
 if(!raw||raw.destination!==destination)return null;
 const hosts=hostList(raw.hosts),allowed=new Set(hosts),ids=new Set(records.map(c=>c.id));
 return {destination,hosts,registryFingerprint:digest(raw.registryFingerprint)?raw.registryFingerprint:null,pages:array(raw.pages).map(p=>pageForStorage(p,allowed,ids)).filter(Boolean)};
}
export function captureVerificationSnapshot(context,destination,records){
 if(!context||context.destination!==destination||!(context.hosts instanceof Set))return null;
 return normalizeVerificationSnapshot({destination,hosts:[...context.hosts],registryFingerprint:registryFingerprint(context.registry,destination),pages:context.inspection?.pages},destination,records);
}
// Current policy comes from the trusted coordinator, never from the snapshot.
// A registry change cannot retroactively promote previously read material.
export function restoreVerificationContext(raw,{destination,hosts,registry,records}){
 const snapshot=normalizeVerificationSnapshot(raw,destination,records);
 if(!snapshot)return null;
 const current=new Set(hostList(hosts instanceof Set?[...hosts]:hosts)),allowed=new Set(snapshot.hosts.filter(h=>current.has(h)));
 const pages=snapshot.pages.filter(p=>approvedURL(p.url,allowed));
 const sameRegistry=snapshot.registryFingerprint!==null&&snapshot.registryFingerprint===registryFingerprint(registry,destination);
 return {destination,hosts:allowed,inspection:{pages},...(sameRegistry?{registry:validateSourceRegistry(registry,destination)}:{})};
}
