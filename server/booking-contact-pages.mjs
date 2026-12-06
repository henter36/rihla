// Trusted official-host scope is supplied by the server, not the traveler
// or a model. All extracted values are candidates, never dispatch authority.
import {createHash} from 'node:crypto';
import {approvedURL,fetchPublicPage} from './research-source-inspection.mjs';
import {htmlTextBlocks} from './research-source-text.mjs';
import {inspectBookingContacts} from './booking-contact-discovery.mjs';
const MAX_BYTES=1024*1024;
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
const validTime=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const mail=x=>typeof x==='string'&&x.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(x);
const phone=x=>typeof x==='string'&&x.length<=40&&/^\+?[0-9 ()-]{7,40}$/.test(x)&&x.replace(/\D/g,'').length>=7;
const contactLabel=/\b(?:contact(?:o|e|ez)?|kontakt|contatti|contact us)\b|تواصل|اتصل/u;
const bookingLabel=/\b(?:book(?:ing)?|reserv(?:a|as|ar|ation|ations|er|ați|es|ierung)|réserv(?:ation|er)|prenotazione)\b|حجز|احجز/u;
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
 if(email){return {kind:'email',value:email,field:'mailto'}}
 if(telephone){return {kind:'phone',value:telephone,field:'tel'}}
 if(bookingLabel.test(a.label)){
  const value=relativeURL(a.raw,url,hosts);
  if(value&&value!==url){return {kind:'booking_link',value,field:'labeled_booking_link'}}
 }
 return null;
}
function labeledText(block){
 const out=[];
 const email=block.match(/^(?:e-?mail|correo(?: electrónico)?|correu(?: electrònic)?|courriel|البريد(?: الإلكتروني)?)\s*:\s*(\S+)$/iu);
 if(email&&mail(email[1])){out.push({kind:'email',value:email[1],field:'labeled_text'})}
 const telephone=block.match(/^(?:tel(?:éfono|èfon|éphone|ephone)?\.?|phone|telefon|هاتف|الهاتف)\s*:\s*(.+)$/iu);
 if(telephone&&phone(telephone[1])){out.push({kind:'phone',value:telephone[1],field:'labeled_text'})}
 return out;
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
  const key=JSON.stringify([c.kind,c.value]);
  if(!candidates.has(key)){candidates.set(key,{...c,source:{url,retrievedAt:page.retrievedAt,sha256,identityMatch},status:'source_candidate'})}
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
 for(const c of structured.candidates){candidates.set(JSON.stringify([c.kind,c.value]),c)}
 const list=[...candidates.values()].slice(0,30);
 return {status:list.length?'contact_candidates':'contact_not_published',candidates:list,contactPages:[...pages].slice(0,3),requiresReview:true,excludeActivity:false};
}
export async function discoverOfficialBookingContacts({rootUrl,identity,officialHosts,fetchPage=fetchPublicPage,clock=Date.now}={}){
 const root=officialHosts instanceof Set?approvedURL(rootUrl,officialHosts):null;
 if(!root||!identity||!norm(identity.name)||!norm(identity.city)||!norm(identity.country)){return {status:'identity_required',candidates:[],pages:[],excludeActivity:false,requiresReview:true}}
 const pending=[root],seen=new Set(),pages=[],candidates=new Map();
 while(pending.length&&seen.size<4){
  const url=pending.shift();
  if(seen.has(url)){continue}
  seen.add(url);
  try{
   const page=await fetchPage(url,{hosts:officialHosts});
   if(approvedURL(page?.url,officialHosts)!==url){throw Error('SOURCE_REDIRECT_UNVERIFIED')}
   const inspected=inspectOfficialContactPage(page,{identity,officialHosts,now:clock()});
   pages.push({url,status:inspected.status});
   for(const c of inspected.candidates){
    const key=JSON.stringify([c.kind,c.value]);
    if(!candidates.has(key)){candidates.set(key,c)}
   }
   if(url===root){pending.push(...inspected.contactPages)}
  }catch{pages.push({url,status:'source_unavailable'})}
 }
 const list=[...candidates.values()].slice(0,50),incomplete=pages.some(p=>!['contact_candidates','contact_not_published'].includes(p.status));
 return {status:list.length?'contact_candidates':incomplete?'source_review_incomplete':'contact_not_published',candidates:list,pages,requiresReview:true,excludeActivity:false};
}
