import {discover} from './providers.mjs';
import {approvedURL} from './research-source-inspection.mjs';
import {discoverOfficialBookingContacts} from './booking-contact-pages.mjs';
const FIELDS=['email','phone','booking_link'];
const clean=(v,n)=>typeof v==='string'&&v.trim()&&v.length<=n&&!/[\x00-\x1f\x7f]/.test(v)?v.trim():null;
function identityInput(identity){
 const name=clean(identity?.name,500),city=clean(identity?.city,200),country=clean(identity?.country,200);
 return name&&city&&country?{name,city,country,street:clean(identity.street,300)}:null;
}
function safeLead(raw){
 if(typeof raw!=='string'||raw.length>2000){return null}
 try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port){return null}u.hash='';return u.href}catch{return null}
}
const missing=(fields,items)=>fields.filter(field=>!items.some(c=>c.kind===field));
export async function researchBookingContacts({identity,rootUrls=[],officialHosts,fields=FIELDS,language=null,allowSearch=false,discoverer=discover,env=process.env,fetcher=fetch,fetchPage,clock=Date.now}={}){
 const place=identityInput(identity),roots=new Set(),pages=[],items=new Map(),leads=[];
 const wanted=Array.isArray(fields)?[...new Set(fields)]:[];
 const result=searchStatus=>{
  const candidates=[...items.values()],missingFields=missing(wanted,candidates);
  return {status:missingFields.length||!place||!wanted.length||wanted.some(f=>!FIELDS.includes(f))||searchStatus==='identity_or_fields_required'?'research_incomplete':'contact_candidates',searchStatus,candidates,missingFields,pages,leads,requiresReview:true,excludeActivity:false};
 };
 if(!place||!(officialHosts instanceof Set)||!Array.isArray(rootUrls)||!wanted.length||wanted.some(f=>!FIELDS.includes(f)))return result('identity_or_fields_required');
 async function read(url){
  if(roots.has(url))return;
  roots.add(url);
  const found=await discoverOfficialBookingContacts({rootUrl:url,identity:place,officialHosts,fetchPage,clock});
  pages.push(...found.pages);
  for(const c of found.candidates){const key=JSON.stringify([c.kind,c.value]);if(!items.has(key))items.set(key,c)}
 }
 for(const raw of rootUrls.slice(0,3)){const url=approvedURL(raw,officialHosts);if(url)await read(url)}
 const gaps=missing(wanted,[...items.values()]);
 if(!gaps.length)return result('not_needed');
 if(allowSearch!==true)return result('not_enabled');
 let report;
 try{report=await discoverer({venue:place,fields:gaps,language:clean(language,35),knownOfficialPages:[...roots]},{env,fetcher,profile:'booking_contact'})}
 catch{return result('provider_unavailable')}
 if(report?.status!=='research_candidate'||!Array.isArray(report.sources))return result('unsourced_result');
 for(const raw of [...new Set(report.sources.map(s=>safeLead(s?.url)).filter(Boolean))].slice(0,12)){
  const known=approvedURL(raw,officialHosts);
  leads.push({url:raw,authority:known?'known_official_host':'unverified_source',status:'source_lead'});
  if(known&&roots.size<6)await read(known);
 }
 return result('completed');
}
