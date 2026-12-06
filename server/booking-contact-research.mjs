import {keepContactCandidate} from './booking-contact-purpose.mjs';
import {discover} from './providers.mjs';
import {approvedURL} from './research-source-inspection.mjs';
import {verifyBookingWebsite} from './booking-contact-authority.mjs';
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
const missing=(fields,items,requireReservationEmail=false)=>fields.filter(field=>!items.some(c=>c.kind===field&&(!requireReservationEmail||field!=='email'||c.purpose==='reservation_explicit'&&typeof c.source?.matchedVenue==='string')));
function validResearchInput(place,officialHosts,rootUrls,authorityHosts,directoryUrls,wanted){
 return !!place&&officialHosts instanceof Set&&Array.isArray(rootUrls)&&authorityHosts instanceof Set&&Array.isArray(directoryUrls)&&wanted.length>0&&wanted.every(f=>FIELDS.includes(f));
}
function createResearchScope({place,officialHosts,authorityHosts,fetchPage,clock}){
 const roots=new Set(),pages=[],items=new Map(),leads=[],authorityChecks=[];
 const scopedHosts=new Set(officialHosts),checkedDirectories=new Set();
 async function read(url){
  if(roots.has(url)){return}
  roots.add(url);
  const found=await discoverOfficialBookingContacts({rootUrl:url,identity:place,officialHosts:scopedHosts,fetchPage,clock});
  pages.push(...found.pages);
  for(const c of found.candidates){keepContactCandidate(items,c)}
 }
 async function readAuthority(raw){
  const directoryUrl=approvedURL(raw,authorityHosts);
  if(!directoryUrl||checkedDirectories.has(directoryUrl)||checkedDirectories.size>=4){return}
  checkedDirectories.add(directoryUrl);
  const verified=await verifyBookingWebsite({directoryUrl,identity:place,authorityHosts,fetchPage,clock});
  authorityChecks.push({directoryUrl,...verified});
  if(verified.status==='website_corroborated'&&roots.size<6){
   scopedHosts.add(verified.host);
   await read(verified.rootUrl);
  }
 }
 async function readLead(raw){
  const known=approvedURL(raw,scopedHosts);
  leads.push({url:raw,authority:known?'known_official_host':'unverified_source',status:'source_lead'});
  if(known&&roots.size<6){await read(known)}
  else{await readAuthority(raw)}
 }
 async function seed(rootUrls,directoryUrls){
  for(const raw of rootUrls.slice(0,3)){const url=approvedURL(raw,scopedHosts);if(url){await read(url)}}
  for(const raw of directoryUrls.slice(0,4)){await readAuthority(raw)}
 }
 return {roots,pages,items,leads,authorityChecks,seed,readLead};
}
function resultFor(scope,wanted,searchStatus,valid,requireReservationEmail){
 const candidates=[...scope.items.values()],missingFields=missing(wanted,candidates,requireReservationEmail);
 return {status:missingFields.length||!valid?'research_incomplete':'contact_candidates',searchStatus,candidates,missingFields,pages:scope.pages,leads:scope.leads,authorityChecks:scope.authorityChecks,requiresReview:true,excludeActivity:false};
}
export async function researchBookingContacts({identity,rootUrls=[],officialHosts,authorityHosts=new Set(),directoryUrls=[],fields=FIELDS,requireReservationEmail=false,language=null,allowSearch=false,discoverer=discover,env=process.env,fetcher=fetch,fetchPage,clock=Date.now}={}){
 const place=identityInput(identity),wanted=Array.isArray(fields)?[...new Set(fields)]:[];
 const valid=validResearchInput(place,officialHosts,rootUrls,authorityHosts,directoryUrls,wanted);
 const scope=createResearchScope({place,officialHosts:officialHosts instanceof Set?officialHosts:[],authorityHosts,fetchPage,clock});
 const result=searchStatus=>resultFor(scope,wanted,searchStatus,valid,requireReservationEmail);
 if(!valid){return result('identity_or_fields_required')}
 await scope.seed(rootUrls,directoryUrls);
 const gaps=missing(wanted,[...scope.items.values()],requireReservationEmail);
 if(!gaps.length)return result('not_needed');
 if(allowSearch!==true)return result('not_enabled');
 let report;
 try{report=await discoverer({venue:place,fields:gaps,language:clean(language,35),knownOfficialPages:[...scope.roots]},{env,fetcher,profile:'booking_contact'})}
 catch{return result('provider_unavailable')}
 if(report?.status!=='research_candidate'||!Array.isArray(report.sources))return result('unsourced_result');
 for(const raw of [...new Set(report.sources.map(s=>safeLead(s?.url)).filter(Boolean))].slice(0,12)){
  await scope.readLead(raw);
 }
 return result('completed');
}
