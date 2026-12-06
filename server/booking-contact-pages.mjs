// Trusted official-host scope is supplied by the server, not the traveler
// or a model. All extracted values are candidates, never dispatch authority.
import {createHash} from 'node:crypto';
import {approvedURL,fetchPublicPage} from './research-source-inspection.mjs';
import {htmlTextBlocks} from './research-source-text.mjs';
import {reservationPurpose,keepContactCandidate} from './booking-contact-purpose.mjs';
import {inspectBookingContacts} from './booking-contact-discovery.mjs';
const MAX_BYTES=1024*1024;
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
const validTime=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const mail=x=>typeof x==='string'&&x.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(x);
const phone=x=>typeof x==='string'&&x.length<=40&&/^\+?[0-9 ()-]{7,40}$/.test(x)&&x.replace(/\D/g,'').length>=7;
const contactLabel=/\b(?:contact(?:o|e|ez)?|kontakt|contatti|contact us)\b|تواصل|اتصل/u;
const bookingWords=new Set(['book','booking','reserva','reservas','reservar','reservation','reservations','reserver','reservați','reserves','reservierung','réservation','réserver','prenotazione','حجز','احجز']);
const bookingLabel=label=>label.split(/[^\p{L}\p{N}]+/u).some(word=>bookingWords.has(word));
const linkLabel=x=>norm(htmlTextBlocks(x).blocks.map(b=>b.text).join(' '));
function cleanHtml(html){
 return html.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style|template|noscript|svg|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ');
}
function decodeHref(raw){
 return raw.replace(/&amp;/gi,'&').replace(/&#64;|&#x40;/gi,'@');
}
function anchors(html){
 const items=[];
 for(const m of cleanHtml(html).matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi)){
  const raw=decodeHref(m[1]??m[2]),label=linkLabel(m[3]);
  if(raw.length<=2000){items.push({raw,label})}
  if(items.length>=500){break}
 }
 return items;
}
function relativeURL(raw,base,hosts){
 try{return approvedURL(new URL(raw,base).href,hosts)}catch{return null}
}
function identityLevel(extracted,identity){
 const text=norm(extracted.blocks.map(b=>b.text).join(' ')),name=norm(identity.name),city=norm(identity.city);
 return name&&city&&text.includes(name)&&text.includes(city)?'name_city_observed':'official_host_only';
}
function schemeValue(raw,scheme,validate){
 if(!raw.toLowerCase().startsWith(scheme+':')){return null}
 try{
  const value=decodeURIComponent(raw.slice(scheme.length+1).split('?')[0]);
  return validate(value)?value:null;
 }catch{return null}
}
function anchorCandidate(a,url,hosts){
 const email=schemeValue(a.raw,'mailto',mail),telephone=schemeValue(a.raw,'tel',phone);
 if(email){return {kind:'email',value:email,field:'mailto',...reservationPurpose(a.label)}}
 if(telephone){return {kind:'phone',value:telephone,field:'tel',...reservationPurpose(a.label)}}
 if(bookingLabel(a.label)){
  const value=relativeURL(a.raw,url,hosts);
  if(value&&value!==url){return {kind:'booking_link',value,field:'labeled_booking_link',...reservationPurpose(a.label)}}
 }
 return null;
}
const emailLabels=new Set(['email','e-mail','correo','correo electrónico','correu','correu electrònic','courriel','البريد','البريد الإلكتروني']);
const phoneLabels=new Set(['tel','tel.','teléfono','telèfon','téléphone','telefone','phone','telefon','هاتف','الهاتف']);
function labeledText(block){
 const i=block.indexOf(':');
 if(i<0||i>40){return []}
 const label=norm(block.slice(0,i)),value=block.slice(i+1).trim(),purpose=reservationPurpose(label);
 if(purpose.purpose&&mail(value)){return [{kind:'email',value,field:'labeled_text',...purpose}]}
 if(purpose.purpose&&phone(value)){return [{kind:'phone',value,field:'labeled_text',...purpose}]}
 if(emailLabels.has(label)&&mail(value)){return [{kind:'email',value,field:'labeled_text'}]}
 if(phoneLabels.has(label)&&phone(value)){return [{kind:'phone',value,field:'labeled_text'}]}
 return [];
}
export function inspectOfficialContactPage(page,{identity,officialHosts,now=Date.now()}={}){
 const empty=status=>({status,candidates:[],contactPages:[],requiresReview:true,excludeActivity:false});
 if(!identity||!norm(identity.name)||!norm(identity.city)||!norm(identity.country)||!(officialHosts instanceof Set)){return empty('identity_required')}
 const url=approvedURL(page?.url,officialHosts);
 if(!url||!validTime(page?.retrievedAt)||Date.parse(page.retrievedAt)>now||typeof page.html!=='string'||Buffer.byteLength(page.html)>MAX_BYTES){return empty('direct_source_required')}
 const extracted=htmlTextBlocks(page.html),identityMatch=identityLevel(extracted,identity),sha256=createHash('sha256').update(page.html).digest('hex');
 const links=anchors(page.html),candidates=new Map(),pages=new Set();
 function add(c){
  if(!c){return}
  keepContactCandidate(candidates,{...c,source:{url,retrievedAt:page.retrievedAt,sha256,identityMatch},status:'source_candidate'});
 }
 for(const a of links){
  add(anchorCandidate(a,url,officialHosts));
  if(contactLabel.test(a.label)){
   const target=relativeURL(a.raw,url,officialHosts);
   if(target&&target!==url){pages.add(target)}
  }
 }
 // Explicit contact labels only. A general footer number or a number in
 // event prose is not evidence that it is a reservation telephone.
 for(const block of extracted.blocks.slice(0,500)){for(const c of labeledText(block.text)){add(c)}}
 const structured=inspectBookingContacts(page,{identity,officialHosts,now});
 for(const c of structured.candidates){keepContactCandidate(candidates,c)}
 const list=[...candidates.values()].slice(0,30);
 return {status:list.length?'contact_candidates':'contact_not_published',candidates:list,contactPages:[...pages].slice(0,3),requiresReview:true,excludeActivity:false};
}
async function retrieveContactPage(url,{identity,officialHosts,fetchPage,clock}){
 try{
  const page=await fetchPage(url,{hosts:officialHosts});
  if(approvedURL(page?.url,officialHosts)!==url){throw new Error('SOURCE_REDIRECT_UNVERIFIED')}
  return inspectOfficialContactPage(page,{identity,officialHosts,now:clock()});
 }catch{return {status:'source_unavailable',candidates:[],contactPages:[]}}
}
function discoveryStatus(list,pages){
 if(list.length){return 'contact_candidates'}
 return pages.some(p=>!['contact_candidates','contact_not_published'].includes(p.status))?'source_review_incomplete':'contact_not_published';
}
export async function discoverOfficialBookingContacts({rootUrl,identity,officialHosts,fetchPage=fetchPublicPage,clock=Date.now}={}){
 const root=officialHosts instanceof Set?approvedURL(rootUrl,officialHosts):null;
 if(!root||!identity||!norm(identity.name)||!norm(identity.city)||!norm(identity.country)){return {status:'identity_required',candidates:[],pages:[],excludeActivity:false,requiresReview:true}}
 const pending=[root],seen=new Set(),pages=[],candidates=new Map();
 while(pending.length&&seen.size<4){
  const url=pending.shift();
  if(seen.has(url)){continue}
  seen.add(url);
  const inspected=await retrieveContactPage(url,{identity,officialHosts,fetchPage,clock});
  pages.push({url,status:inspected.status});
  for(const c of inspected.candidates){
   keepContactCandidate(candidates,c);
  }
  if(url===root){pending.push(...inspected.contactPages)}
 }
 const list=[...candidates.values()].slice(0,50);
 return {status:discoveryStatus(list,pages),candidates:list,pages,requiresReview:true,excludeActivity:false};
}
