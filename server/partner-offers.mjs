import {readFileSync,statSync} from 'node:fs';
import {isAbsolute} from 'node:path';
// Explicit operator-approved matches only. No provider calls or live claims.
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const label=(x,max=200)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const key=(...parts)=>JSON.stringify(parts);
const invalid=()=>{throw Error('PARTNER_REGISTRY_INVALID');};
function compare(a,b){if(a===b)return 0;return a<b?-1:1}
const fields=['product','date','adults','children'];
function validParameters(p){
  if(!record(p)||!label(p.product,80)||Object.keys(p).some(k=>!fields.includes(k)))return false;
  const names=Object.values(p);
  return names.every(n=>typeof n==='string'&&/^[A-Za-z0-9_.-]{1,80}$/.test(n))&&new Set(names).size===names.length;
}
function normalizePartner(p){
  if(!record(p)||!label(p.partnerId,80)||!label(p.partnerName)||!label(p.hostname,253)||!label(p.url,2000)||typeof p.isAffiliate!=='boolean'||!validParameters(p.parameters))invalid();
  const url=new URL(p.url);
  if(url.protocol!=='https:'||url.hostname!==p.hostname||url.username||url.password||url.port||url.hash)invalid();
  for(const name of Object.values(p.parameters)){
    if(url.searchParams.has(name))invalid();
  }
  return {...p,url:url.href,parameters:{...p.parameters}};
}
function normalizeMatch(m,partners){
  if(!record(m)||!partners.has(m.partnerId)||!label(m.tripId)||!label(m.activityId,2000)||!label(m.title,500)||!label(m.place,500)||!label(m.productRef,500)||!label(m.matchedBy)||!label(m.verifiedAt,40))invalid();
  const date=new Date(m.verifiedAt);
  if(!Number.isFinite(date.getTime())||date.toISOString()!==m.verifiedAt)invalid();
  return {...m};
}
function fillLink(partner,match,day,party){
  const url=new URL(partner.url),p=partner.parameters;
  url.searchParams.set(p.product,match.productRef);
  if(p.date)url.searchParams.set(p.date,day.date);
  if(party){
    if(p.adults)url.searchParams.set(p.adults,String(party.adults));
    if(p.children)url.searchParams.set(p.children,String(party.children));
  }
  return url.href;
}
function publicOffer(partner,match,day,party){
  return {partnerId:partner.partnerId,partnerName:partner.partnerName,deepLink:fillLink(partner,match,day,party),isAffiliate:partner.isAffiliate,availability:'unknown',availabilityCheckedAt:null,price:null,cancellation:null,cancellationCheckedAt:null,rating:null};
}
export function createPartnerOfferRegistry({partners=[],matches=[]}={}){
  if(!Array.isArray(partners)||partners.length>100||!Array.isArray(matches)||matches.length>10000)invalid();
  const byPartner=new Map(),byActivity=new Map(),seen=new Set();
  for(const raw of partners){
    const p=normalizePartner(raw);
    if(byPartner.has(p.partnerId))invalid();
    byPartner.set(p.partnerId,p);
  }
  for(const raw of matches){
    const m=normalizeMatch(raw,byPartner),identity=key(m.tripId,m.activityId,m.partnerId,m.productRef);
    if(seen.has(identity))invalid();
    seen.add(identity);
    const scope=key(m.tripId,m.activityId),list=byActivity.get(scope)??[];
    list.push(m);
    byActivity.set(scope,list);
  }
  return {list(trip,activityId){
    const day=trip.days.find(d=>d.activities.some(a=>a.id===activityId));
    if(!day)throw Object.assign(Error('نشاط غير موجود'),{code:'ACTIVITY_NOT_FOUND',status:404});
    const activity=day.activities.find(a=>a.id===activityId);
    const matched=activity.bookingKey||activity.completed?[]:(byActivity.get(key(trip.id,activityId))??[]).filter(m=>m.title===activity.title&&m.place===activity.place);
    const offers=matched.sort((a,b)=>compare(a.partnerId,b.partnerId)||compare(a.productRef,b.productRef)).slice(0,3).map(m=>publicOffer(byPartner.get(m.partnerId),m,day,trip.travelers));
    return {activityId,rankingBasis:'availability,cancellation,price,rating',offers};
  }};
}

// Trusted operator configuration, never supplied by the traveler's HTTP request.
// No partner is implicitly enabled. Do not put private match files in Git.
// The caller owns permissions and retention of this deployment-local file.
export function configuredPartnerOffers(env=process.env){
 const path=env.RIHLA_PARTNER_REGISTRY_FILE;
 if(!path)return createPartnerOfferRegistry();
 if(typeof path!=='string'||!isAbsolute(path))invalid();
 const info=statSync(path);
 if(!info.isFile()||info.size>4*1024*1024)invalid();
 return createPartnerOfferRegistry(JSON.parse(readFileSync(path,'utf8')));
}
// Both the activity card and its offers use the same authoritative registry.
// A matching product is not a claim that a ticket is available.
export function partnerBookingStates(model,trip,registry){
 return {...model,days:model.days.map(day=>({...day,items:day.items.map(item=>{
  if(item.kind!=='activity'||item.bookingState!=='unknown'||item.completed)return item;
  if(registry.list(trip,item.activityId).offers.length===0)return item;
  return {...item,bookingState:'bookable'};
 })}))};
}
