// A structured organizer declaration is an attributed claim, not authority
// verified independently. Never follow organizer links from this module.
import {registeredSourceScope,validateSourceRegistry} from './research-source-coverage.mjs';
const norm=s=>typeof s==='string'?s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
function publicLink(raw){
 if(typeof raw!=='string'||raw.length>2000)return null;
 try{
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.username||u.password||u.port||!u.hostname.includes('.')||u.hostname.includes(':'))return null;
  u.hash='';return u.href;
 }catch{return null}
}
export function reportedOrganizers(raw){
 const list=Array.isArray(raw)?raw:[raw],out=[];
 for(const n of list){
  if(!n||typeof n!=='object'||Array.isArray(n)||typeof n.name!=='string'||!n.name.trim()||n.name.length>200)continue;
  const url=publicLink(n.url);if(!url)continue;
  const row={name:n.name.trim(),url};
  if(!out.some(x=>x.url===row.url&&norm(x.name)===norm(row.name)))out.push(row);
 }
 return out;
}
function exactSession(event,record,day,stop){
 return record.name===stop.title&&record.place===stop.place&&norm(event.name)===norm(record.name)&&norm(event.place)===norm(record.place)&&event.usableFixedWindow===true&&event.eventStatus==='EventScheduled'&&
 event.localStart?.date===day.date&&event.localEnd?.date===day.date&&event.localStart.time===hhmm(stop.start)&&event.localEnd.time===hhmm(stop.start+stop.duration)&&stop.fixed===true;
}
const hhmm=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
function matchingSource(page,registry,destination,hosts){
 const url=publicLink(page.url);
 if(page.status!=='retrieved'||!url||!hosts.has(new URL(url).hostname)||!page.sha256||!page.retrievedAt)return null;
 const scope=registeredSourceScope(registry,destination,url);
 if(scope?.category!=='organizers')return null;
 const source=registry.categories.find(c=>c.category==='organizers')?.sources.find(s=>s.id===scope.sourceId);
 return source?{source,url}:null;
}
export function organizerSessionEvidence(record,day,stop,{inspection={},registry,destination,hosts=new Set()}={}){
 if(!registry||!stop.fixed)return [];
 const configured=validateSourceRegistry(registry,destination),rows=[];
 for(const page of inspection.pages??[]){
  const match=matchingSource(page,configured,destination,hosts);
  if(!match)continue;
  const activity=page.activities?.find(a=>a.activityId===record.id);
  for(const event of activity?.matchedEvents??[]){
   if(!exactSession(event,record,day,stop))continue;
   const organizers=reportedOrganizers(event.organizers);
   if(organizers.length!==1)continue;
   const o=organizers[0];
   if(norm(o.name)!==norm(match.source.name)||new URL(o.url).hostname!==match.source.host)continue;
   rows.push({status:'registered_organizer_claim_matched',name:o.name,organizerUrl:o.url,sourceId:match.source.id,url:match.url,sha256:page.sha256,retrievedAt:page.retrievedAt,date:day.date,start:event.localStart.time,end:event.localEnd.time});
  }
 }
 return rows;
}

// A separate registered institutional publisher naming the same organizer
// and exact session corroborates the declaration, not corporate independence
// or the actual operation of the event.
function institutionalEvidence(page,{registry,destination,hosts}){
 const url=publicLink(page.url);
 if(page.status!=='retrieved'||!url||!hosts.has(new URL(url).hostname)||!page.sha256||!page.retrievedAt)return null;
 const scope=registeredSourceScope(registry,destination,url);
 if(scope?.category!=='local_institutions')return null;
 return {url,sourceId:scope.sourceId,sha256:page.sha256,retrievedAt:page.retrievedAt};
}
function matchesClaim(o,claim,page,url){
 return new URL(url).hostname!==new URL(claim.url).hostname&&!(page.sha256===claim.sha256)&&norm(o.name)===norm(claim.name)&&o.url===claim.organizerUrl;
}
function corroborationRows(page,institution,claims,record,day,stop){
 const activity=page.activities?.find(a=>a.activityId===record.id),rows=[];
 for(const event of activity?.matchedEvents??[]){
  if(!exactSession(event,record,day,stop))continue;
  const organizers=reportedOrganizers(event.organizers);
  if(organizers.length!==1)continue;
  for(const claim of claims.filter(c=>matchesClaim(organizers[0],c,page,institution.url))){
   rows.push({status:'cross_publisher_organizer_claim',organizer:claim,institution});
  }
 }
 return rows;
}
export function corroboratedOrganizerClaims(claims,record,day,stop,{inspection={},registry,destination,hosts=new Set()}={}){
 if(!registry||!claims.length)return [];
 const rows=[];
 for(const page of inspection.pages??[]){
  const institution=institutionalEvidence(page,{registry,destination,hosts});
  if(institution)rows.push(...corroborationRows(page,institution,claims,record,day,stop));
 }
 return rows;
}
