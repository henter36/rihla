// Direct-source candidate extraction, not a trusted recipient grant.
// Pages are retrieved by the existing bounded, SSRF-protected inspector.
// A matching structured venue must agree with a separately established
// name and locality. A source candidate never removes an itinerary item.
import {createHash} from 'node:crypto';
import {approvedURL} from './research-source-inspection.mjs';
import {reservationPurpose,keepContactCandidate} from './booking-contact-purpose.mjs';
import {structuredVenue} from './activity-identity.mjs';
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
const text=(x,max)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=max&&!/[<>\x00-\x1f\x7f]/.test(x);
const iso=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const mail=x=>text(x,254)&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(x);
const phone=x=>text(x,40)&&/^\+?[0-9 ()-]{7,40}$/.test(x)&&x.replace(/\D/g,'').length>=7;
const types=n=>(Array.isArray(n?.['@type'])?n['@type']:[n?.['@type']]).map(x=>typeof x==='string'?x.replace(/^https?:\/\/schema\.org\//,''):'');
const venues=new Set(['Restaurant','FoodEstablishment','LocalBusiness','TouristAttraction','Museum','AmusementPark','Zoo','Aquarium','Park','SportsActivityLocation','EventVenue','PerformingArtsTheater']);
export function bookingVenueNodes(html){
 const out=[];
 function visit(n,depth=0){
  if(depth>8||out.length>=100||!n||typeof n!=='object'){return}
  if(Array.isArray(n)){for(const x of n.slice(0,100)){visit(x,depth+1)}return}
  if(types(n).some(t=>venues.has(t))){out.push(n)}
  if(n['@graph']){visit(n['@graph'],depth+1)}
 }
 for(const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)){
  if(!/\btype\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json(?=\s|$))/i.test(m[1])){continue}
  try{visit(JSON.parse(m[2]))}catch{/* malformed metadata is not evidence */}
 }
 return out;
}
export function matchesBookingVenue(n,identity){
 const v=structuredVenue(n),a=v?.address;
 if(!v||norm(v.name)!==norm(identity.name)||!a||norm(a.city)!==norm(identity.city)||norm(a.country)!==norm(identity.country)){return false}
 return !identity.street||norm(a.street)===norm(identity.street);
}
function bookingURL(n,hosts){
 if(!types(n).includes('ReserveAction')){return null}
 const target=n.target,raw=typeof target==='string'?target:target?.urlTemplate;
 if(typeof raw!=='string'||/[{}]/.test(raw)){return null}
 return approvedURL(raw,hosts);
}
function contacts(n,hosts){
 const out=[];
 if(mail(n.email)){out.push({kind:'email',value:n.email,field:'email'})}
 if(phone(n.telephone)){out.push({kind:'phone',value:n.telephone,field:'telephone'})}
 const points=Array.isArray(n.contactPoint)?n.contactPoint:[n.contactPoint];
 for(const point of points.slice(0,20)){
  const purpose=reservationPurpose(point?.contactType);
  if(!purpose.purpose){continue}
  if(mail(point.email)){out.push({kind:'email',value:point.email,field:'contactPoint.email',...purpose})}
  if(phone(point.telephone)){out.push({kind:'phone',value:point.telephone,field:'contactPoint.telephone',...purpose})}
 }
 const actions=Array.isArray(n.potentialAction)?n.potentialAction:[n.potentialAction];
 for(const a of actions.slice(0,20)){
  const value=bookingURL(a,hosts);
  if(value){out.push({kind:'booking_link',value,field:'potentialAction.ReserveAction.target',purpose:'reservation_explicit',purposeEvidence:'ReserveAction'})}
 }
 return out;
}
export function inspectBookingContacts(page,{identity,officialHosts,now=Date.now()}={}){
 const result=(status,candidates=[])=>({status,candidates,requiresReview:true,excludeActivity:false});
 if(!identity||!text(identity.name,500)||!text(identity.city,200)||!text(identity.country,200)||!(officialHosts instanceof Set)||!Number.isSafeInteger(now)){return result('identity_required')}
 const url=approvedURL(page?.url,officialHosts);
 if(!url||!iso(page?.retrievedAt)||Date.parse(page.retrievedAt)>now||typeof page.html!=='string'||Buffer.byteLength(page.html)>1024*1024){return result('direct_source_required')}
 const matches=bookingVenueNodes(page.html).filter(n=>matchesBookingVenue(n,identity));
 if(!matches.length){return result('no_exact_venue_match')}
 const sha256=createHash('sha256').update(page.html).digest('hex'),unique=new Map();
 for(const n of matches){
  for(const c of contacts(n,officialHosts)){
   keepContactCandidate(unique,{...c,source:{url,retrievedAt:page.retrievedAt,sha256,matchedVenue:n.name},status:'source_candidate'});
  }
 }
 const candidates=[...unique.values()].slice(0,20);
 return result(candidates.length?'contact_candidates':'contact_not_published',candidates);
}
