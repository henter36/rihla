import {readFileSync,statSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {openPublicIndex,indexPath} from './public-index.mjs';
// Explicit operator-approved matches only. No provider calls or live claims.
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const label=(x,max=200)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const key=(...parts)=>JSON.stringify(parts);
const invalid=()=>{throw Error('PARTNER_REGISTRY_INVALID');};
function compare(a,b){
 if(a===b){
  return 0;
 }
 return a<b?-1:1;
}
const fields=['product','date','adults','children'];
function validParameters(p){
  if(!record(p)||!label(p.product,80)||Object.keys(p).some(k=>!fields.includes(k))){
   return false;
  }
  const names=Object.values(p);
  return names.every(n=>typeof n==='string'&&/^[A-Za-z0-9_.-]{1,80}$/.test(n))&&new Set(names).size===names.length;
}
function normalizePartner(p){
  if(!record(p)||!label(p.partnerId,80)||!label(p.partnerName)||!label(p.hostname,253)||!label(p.url,2000)||typeof p.isAffiliate!=='boolean'||!validParameters(p.parameters)){
   invalid();
  }
  const url=new URL(p.url);
  if(url.protocol!=='https:'||url.hostname!==p.hostname||url.username||url.password||url.port||url.hash){
   invalid();
  }
  for(const name of Object.values(p.parameters)){
    if(url.searchParams.has(name)){
     invalid();
    }
  }
  return {...p,url:url.href,parameters:{...p.parameters}};
}
function normalizeMatch(m,partners){
  if(!record(m)||!partners.has(m.partnerId)||!label(m.tripId)||!label(m.activityId,2000)||!label(m.title,500)||!label(m.place,500)||!label(m.productRef,500)||!label(m.matchedBy)||!label(m.verifiedAt,40)){
   invalid();
  }
  const date=new Date(m.verifiedAt);
  if(!Number.isFinite(date.getTime())||date.toISOString()!==m.verifiedAt){
   invalid();
  }
  return {...m};
}
function fillLink(partner,match,day,party){
  const url=new URL(partner.url),p=partner.parameters;
  url.searchParams.set(p.product,match.productRef);
  if(p.date){
   url.searchParams.set(p.date,day.date);
  }
  if(party){
    if(p.adults){
     url.searchParams.set(p.adults,String(party.adults));
    }
    if(p.children){
     url.searchParams.set(p.children,String(party.children));
    }
  }
  return url.href;
}
function publicOffer(partner,match,day,party){
  return {partnerId:partner.partnerId,partnerName:partner.partnerName,deepLink:fillLink(partner,match,day,party),isAffiliate:partner.isAffiliate,availability:'unknown',availabilityCheckedAt:null,price:null,cancellation:null,cancellationCheckedAt:null,rating:null};
}
export function createPartnerOfferRegistry({partners=[],matches=[]}={}){
  if(!Array.isArray(partners)||partners.length>100||!Array.isArray(matches)||matches.length>10000){
   invalid();
  }
  const byPartner=new Map(),byActivity=new Map(),seen=new Set();
  for(const raw of partners){
    const p=normalizePartner(raw);
    if(byPartner.has(p.partnerId)){
     invalid();
    }
    byPartner.set(p.partnerId,p);
  }
  for(const raw of matches){
    const m=normalizeMatch(raw,byPartner),identity=key(m.tripId,m.activityId,m.partnerId,m.productRef);
    if(seen.has(identity)){
     invalid();
    }
    seen.add(identity);
    const scope=key(m.tripId,m.activityId),list=byActivity.get(scope)??[];
    list.push(m);
    byActivity.set(scope,list);
  }
  return {list(trip,activityId){
    const day=trip.days.find(d=>d.activities.some(a=>a.id===activityId));
    if(!day){
     throw Object.assign(Error('نشاط غير موجود'),{code:'ACTIVITY_NOT_FOUND',status:404});
    }
    const activity=day.activities.find(a=>a.id===activityId);
    const matched=activity.bookingKey||activity.completed?[]:(byActivity.get(key(trip.id,activityId))??[]).filter(m=>m.title===activity.title&&m.place===activity.place);
    const offers=matched.sort((a,b)=>compare(a.partnerId,b.partnerId)||compare(a.productRef,b.productRef)).slice(0,3).map(m=>publicOffer(byPartner.get(m.partnerId),m,day,trip.travelers));
    return {activityId,rankingBasis:'availability,cancellation,price,rating',offers};
  }};
}

// Trusted operator configuration, never supplied by the traveler's HTTP request.
// No partner is implicitly enabled. Do not put private match files in Git.
// The caller owns permissions and retention of this deployment-local file.
const publicItemId=x=>typeof x==='string'&&/^(venue|session):[a-f0-9]{64}$/.test(x);
const normalizedDestination=x=>String(x??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const timeMinutes=x=>Number(x.slice(0,2))*60+Number(x.slice(3));
function sessionFits(session,day,activity){
 return !session||session.date===day.date&&session.zone===day.zone&&timeMinutes(session.start)===activity.start&&timeMinutes(session.end)===activity.start+activity.duration;
}
export function createLibraryOfferRegistry({partners=[],bindings=[],lookupApproved}={}){
 const empty=createPartnerOfferRegistry({partners});
 if(!Array.isArray(bindings)||bindings.length>10000||typeof lookupApproved!=='function'){
  invalid();
 }
 const partnerIds=new Set(partners.map(p=>p.partnerId)),byTrip=new Map(),seen=new Set();
 for(const b of bindings){
  if(!record(b)||Object.keys(b).some(k=>!['tripId','activityId','title','place','destination','itemId'].includes(k))||!label(b.tripId)||!label(b.activityId,2000)||!label(b.title,500)||!label(b.place,500)||!label(b.destination)||!publicItemId(b.itemId)){
   invalid();
  }
  const k=key(b.tripId,b.activityId);
  if(seen.has(k)){
   invalid();
  }
  seen.add(k);
  const list=byTrip.get(b.tripId)??[];
  if(list.length>=500){
   invalid();
  }
  list.push({...b});byTrip.set(b.tripId,list);
 }
 function forTrip(trip){
  const scope=(byTrip.get(trip.id)??[]).filter(b=>b.destination===trip.destination);
  if(!scope.length){
   return empty;
  }
  const rows=lookupApproved([...new Set(scope.map(b=>b.itemId))]);
  if(!Array.isArray(rows)){
   invalid();
  }
  const matches=[];
  for(const b of scope){
   const day=trip.days.find(d=>d.activities.some(a=>a.id===b.activityId));
   const activity=day?.activities.find(a=>a.id===b.activityId);
   if(!activity||activity.title!==b.title||activity.place!==b.place){
    continue;
   }
   for(const row of rows.filter(r=>r.itemId===b.itemId&&r.destination===normalizedDestination(b.destination)&&partnerIds.has(r.partnerId)&&sessionFits(r.session,day,activity))){
    matches.push({tripId:b.tripId,activityId:b.activityId,title:b.title,place:b.place,partnerId:row.partnerId,productRef:row.productRef,matchedBy:row.matchedBy,verifiedAt:row.verifiedAt});
   }
  }
  return createPartnerOfferRegistry({partners,matches});
 }
 return {forTrip,list:(trip,id)=>forTrip(trip).list(trip,id)};
}
export function configuredPartnerOffers(env=process.env){
 const path=env.RIHLA_PARTNER_REGISTRY_FILE;
 if(!path){
  return createPartnerOfferRegistry();
 }
 if(typeof path!=='string'||!isAbsolute(path)){
  invalid();
 }
 const info=statSync(path);
 if(!info.isFile()||info.size>4*1024*1024){
  invalid();
 }
 const config=JSON.parse(readFileSync(path,'utf8'));
 if(!record(config)||Object.keys(config).some(k=>!['partners','bindings'].includes(k))){
  invalid();
 }
 const file=env.RIHLA_INDEX_POLICY_FILE;
 if(typeof file!=='string'||!isAbsolute(file)){
  invalid();
 }
 return createLibraryOfferRegistry({...config,lookupApproved:ids=>{
  const db=openPublicIndex(indexPath(env),JSON.parse(readFileSync(file,'utf8')));
  try{return db.approvedPartnerMatches(ids)}finally{db.close()}
 }});
}
// Both the activity card and its offers use the same authoritative registry.
// A matching product is not a claim that a ticket is available.
export function partnerBookingStates(model,trip,registry){
 const scoped=registry.forTrip?.(trip)??registry;
 return {...model,days:model.days.map(day=>({...day,items:day.items.map(item=>{
  if(item.kind!=='activity'||item.bookingState!=='unknown'||item.completed){
   return item;
  }
  if(scoped.list(trip,item.activityId).offers.length===0){
   return item;
  }
  return {...item,bookingState:'bookable'};
 })}))};
}
