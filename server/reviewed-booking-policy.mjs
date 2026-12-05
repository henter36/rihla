// Internal projection of independently reviewed, date-specific operating evidence.
 // No network, no provider response retention, no client-supplied evidence.
import {createHash} from 'node:crypto';
const HOUR=3600000;
const validTime=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const exact=(r,keys)=>r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).every(k=>keys.includes(k));
const approvedSource=r=>r.authority==='organizer_confirmed'&&typeof r.dossierRef==='string'&&/^dossier-[a-f0-9-]{36}$/.test(r.dossierRef)&&typeof r.reviewer==='string'&&r.reviewer.length>0&&typeof r.approver==='string'&&r.approver.length>0&&r.reviewer!==r.approver;
function safeUrl(raw){
 try{
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash){return null}
  return u.href;
 }catch{return null}
}
function fresh(r,now){
 if(!validTime(r.reviewedAt)||!validTime(r.expiresAt)){return false}
 const start=Date.parse(r.reviewedAt),end=Date.parse(r.expiresAt);
 return start<=now&&end>now&&end-start<=7*24*HOUR;
}
function matches(r,trip,day,item,now){
 return exact(r,['tripId','revision','dayId','date','activityId','title','place','start','duration','policy','authority','url','dossierRef','reviewer','approver','reviewedAt','expiresAt'])&&r.tripId===trip.id&&r.revision===trip.revision&&r.dayId===day.id&&r.date===day.date&&r.activityId===item.activityId&&r.title===item.title&&r.place===item.place&&r.start===item.start&&r.duration===item.duration&&approvedSource(r)&&fresh(r,now)&&!!safeUrl(r.url)&&['not_required','required'].includes(r.policy);
}
function source(trip,item,r){
 const id='source:'+createHash('sha256').update(JSON.stringify([trip.id,trip.revision,item.activityId,r.url,r.reviewedAt,r.policy])).digest('hex');
 return {id,activityId:item.activityId,url:safeUrl(r.url),field:'bookingRequirement',value:r.policy,retrievedAt:null,sourcePeriodYear:null,status:'operator_reviewed_organizer_policy',authority:'organizer_confirmed'};
}
// Only a trusted operator integration can supply reviewed records. No raw
// scraped booking note, free-entry price, or absence of a booking link qualifies.
export function applyReviewedBookingPolicies(model,trip,records=[],now=Date.now()){
 if(!Array.isArray(records)||records.length>500||!Number.isFinite(now)){return model}
 const sources=new Map(model.sources.map(s=>[s.id,s]));
 const days=model.days.map(day=>({...day,items:day.items.map(item=>{
  if(item.kind!=='activity'||item.bookingState!=='unknown'||item.completed){return item}
  const applicable=records.filter(r=>matches(r,trip,day,item,now));
  if(!applicable.length||applicable.some(r=>r.policy!=='not_required')){return item}
  const refs=new Set(item.sourceIds);
  let newest=applicable[0];
  for(const r of applicable){
   if(Date.parse(r.reviewedAt)>Date.parse(newest.reviewedAt)){
    newest=r;
   }
  }
  for(const r of applicable){
   const s=source(trip,item,r);sources.set(s.id,s);refs.add(s.id);
  }
  return {...item,bookingState:'not_required',sourceIds:[...refs],sourceRefs:[...refs],verifiedAt:newest.reviewedAt};
 })}));
 return {...model,days,sources:[...sources.values()]};
}
