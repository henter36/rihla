import {MAX_SOURCE_REQUESTS} from './research-source-budget.mjs';
// Short public-source card observations. Never persist raw page or map
// provider responses, coordinates, personal appointments or guessed content.
import {createHash} from 'node:crypto';
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';
const clean=x=>typeof x==='string'?x.replace(/\s+/g,' ').trim():'';
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const text=(x,n)=>typeof x==='string'&&x===clean(x)&&x.length>0&&x.length<=n&&!/[<>\x00-\x1f\x7f@]|https?:|www\./i.test(x);
function publicUrl(raw){
 try{
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.href.length>2000){return null}
  if(/(?:^|\.)(?:google(?:\.[a-z]{2,3}){1,2}|googleapis\.com|gstatic\.com|googleusercontent\.com|goo\.gl|bing\.com|mapbox\.com|here\.com|tripadvisor\.com)$/.test(u.hostname)){return null}
  return u.href;
 }catch{return null}
}
function canonical(raw){
 try{const u=new URL(raw);u.hash='';for(const k of [...u.searchParams.keys()]){if(/^utm_/i.test(k)){u.searchParams.delete(k)}}return publicUrl(u.href)}catch{return null}
}
function shortSummary(raw){
 const value=clean(raw);
 // Display a short attributed excerpt, not an invented summary or a long
 // verbatim extract. Avoid silently clipping a sentence in mid-thought.
 if(!text(value,280)||value.split(' ').length>25||/\b(?:\+?\d[\s().-]*){8,}\b/.test(value)){return null}
 return value;
}
function addressOf(venue){
 if(!venue?.address){return null}
 const {street,city,postalCode,country}=venue.address;
 if(!text(clean(street),140)||!text(clean(city),100)){return null}
 const value=[street,postalCode,city,country].map(clean).filter(Boolean).join(', ');
 return text(value,200)?value:null;
}
function rowFor(card,field,value,day,source){
 return value?{activityId:card.id,title:card.name,place:card.place,date:day,field,value,...source}:null;
}
function structuredRows(card,event,source){
 if(norm(event?.name)!==norm(card.name)||norm(event?.place)!==norm(card.place)||!date(event.localStart?.date)||event.usableFixedWindow!==true){return []}
 const day=event.localStart.date,venue=event.venue;
 const address=norm(venue?.name)===norm(card.place)?addressOf(venue):null;
 return [rowFor(card,'address',address,day,source),rowFor(card,'summary',shortSummary(event.description),day,source)].filter(Boolean);
}
const labelFields=new Map([
 ['location','place'],['lloc','place'],['lugar','place'],['venue','place'],
 ['address','address'],['adreça','address'],['dirección','address'],
 ['description','summary'],['descripció','summary'],['descripción','summary']
]);
function labeledRows(card,match,source){
 // A venue heading and explicit same-place label must both match. Events
 // require a dated structured observation, so do not borrow generic text.
 if(card.kind!=='place'||norm(match?.matchedName)!==norm(card.name)||typeof match.context!=='string'){return []}
 const lines=match.context.split(/\r?\n/).map(clean).filter(Boolean);
 const start=lines.findIndex(l=>norm(l)===norm(card.name));
 if(start<0){return []}
 const fields=new Map();
 for(const line of lines.slice(start+1,start+7)){
  const colon=line.indexOf(':');
  if(colon<1){break}
  const field=labelFields.get(norm(line.slice(0,colon))),value=clean(line.slice(colon+1));
  if(!field||!value){break}
  if(fields.has(field)&&fields.get(field)!==value){return []}
  fields.set(field,value);
 }
 if(norm(fields.get('place'))!==norm(card.place)){return []}
 const address=fields.get('address');
 return [rowFor(card,'address',text(address,200)?address:null,null,source),rowFor(card,'summary',shortSummary(fields.get('summary')),null,source)].filter(Boolean);
}
function mixedObservation(o){
 return String(o.evidence??'').split('\n').slice(1).some(line=>{
  const value=line.trimStart().toLowerCase();
  if(['if you want','important notes','ملاحظات مهمة'].some(prefix=>value.startsWith(prefix))){return true}
  if(!value.startsWith('notes')){return false}
  const tail=value.slice(5).trimStart();
  return !tail||tail.startsWith('/')||tail.startsWith(':');
 });
}
export function extractActivityCardEvidence(card,inspection){
 if(card?.sourceReview?.identityReviewRequired||card?.sourceReview?.conflicts?.length){return []}
 const report=inspection?.result??inspection;
 if(report?.status!=='direct_source_inspection'){return []}
 const allowed=new Set([...(card.sources??[]),...(card.sourceReview?.observations??[]).filter(o=>!mixedObservation(o)).flatMap(o=>o.sources??[])].map(s=>canonical(s.url)).filter(Boolean));
 const rows=[];
 for(const page of (report.pages??[]).slice(0,MAX_SOURCE_REQUESTS)){
  const url=canonical(page.url);
  if(page.status!=='retrieved'||page.format!=='html'||!allowed.has(url)||!stamp(page.retrievedAt)||!digest(page.sha256)){continue}
  const source={url,retrievedAt:page.retrievedAt,sha256:page.sha256};
  for(const result of (page.activities??[]).filter(a=>a.activityId===card.id)){
   for(const event of (result.matchedEvents??[]).slice(0,10)){rows.push(...structuredRows(card,event,source))}
   for(const match of (result.textEvidence?.matches??[]).slice(0,4)){rows.push(...labeledRows(card,match,source))}
  }
 }
 return rows.slice(0,100);
}
function validRow(row){
 if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==9){return false}
 if(!text(row.activityId,2000)||!text(row.title,500)||!text(row.place,500)||row.date!==null&&!date(row.date)){return false}
 if(!publicUrl(row.url)||!stamp(row.retrievedAt)||!digest(row.sha256)){return false}
 return row.field==='address'?text(row.value,200):row.field==='summary'&&text(row.value,280)&&shortSummary(row.value)===row.value;
}
function activityIndex(trip){
 return new Map(trip.days.flatMap(day=>day.activities.filter(a=>a.provenance!=='user_added').map(a=>[a.id,{a,date:day.date}])));
}
export function pruneActivityCardEvidence(trip,rows){
 if(!Array.isArray(rows)){return []}
 const index=activityIndex(trip),seen=new Set(),out=[];
 for(const row of rows.slice(0,1000)){
  if(!validRow(row)){continue}
  const found=index.get(row.activityId);
  if(!found||found.a.title!==row.title||found.a.place!==row.place||row.date!==null&&row.date!==found.date){continue}
  const key=JSON.stringify([row.activityId,row.date,row.field,row.value,row.url,row.retrievedAt,row.sha256]);
  if(seen.has(key)){continue}
  seen.add(key);
  out.push({activityId:row.activityId,title:row.title,place:row.place,date:row.date,field:row.field,value:row.value,url:row.url,retrievedAt:row.retrievedAt,sha256:row.sha256});
 }
 return out;
}
export function collectActivityCardEvidence(trip,records){
 if(!Array.isArray(records)){return []}
 // Filter by exact scheduled identity before any row limit. Unscheduled
 // discovery candidates must never consume the budget for a selected visit.
 const index=activityIndex(trip);
 const scheduled=records.filter(r=>{
  const found=index.get(r?.id);
  return found&&found.a.title===r.name&&found.a.place===r.place;
 });
 return pruneActivityCardEvidence(trip,scheduled.flatMap(r=>Array.isArray(r.cardEvidence)?r.cardEvidence.filter(row=>row?.activityId===r.id&&row.title===r.name&&row.place===r.place&&(row.date===null||row.date===index.get(r.id).date)).slice(0,100):[]));
}
function sourceId(tripId,row){
 return 'source:'+createHash('sha256').update(JSON.stringify([tripId,row.activityId,row.date,row.field,row.value,row.url,row.retrievedAt,row.sha256])).digest('hex');
}
function choose(rows,field){
 const candidates=rows.filter(r=>r.field===field);
 if(new Set(candidates.map(r=>r.value)).size!==1){return null}
 return candidates.toSorted((a,b)=>b.retrievedAt.localeCompare(a.retrievedAt)||a.url.localeCompare(b.url))[0];
}
function enrichCard(item,rows,modelId,sources){
 const result={...item,sourceIds:[...item.sourceIds],sourceRefs:[...item.sourceRefs]};
 for(const field of ['address','summary']){
  const selected=choose(rows,field);
  if(!selected){continue}
  const id=sourceId(modelId,selected);
  sources.set(id,{id,activityId:item.activityId,url:selected.url,field,value:selected.value,retrievedAt:selected.retrievedAt,sourcePeriodYear:null,status:'source_observation_unconfirmed',authority:'not_established'});
  if(!result.sourceIds.includes(id)){result.sourceIds.push(id)}
  if(!result.sourceRefs.includes(id)){result.sourceRefs.push(id)}
  result[field]=field==='summary'?{text:selected.value,sourceId:id}:selected.value;
 }
 return result;
}
export function applyActivityCardEvidence(model,trip,rows){
 const active=pruneActivityCardEvidence(trip,rows);
 if(!active.length){return model}
 const sources=new Map(model.sources.map(s=>[s.id,s])),byActivity=new Map();
 for(const row of active){
  const items=byActivity.get(row.activityId)??[];
  items.push(row);byActivity.set(row.activityId,items);
 }
 const days=model.days.map(day=>({...day,items:day.items.map(item=>byActivity.has(item.activityId)?enrichCard(item,byActivity.get(item.activityId),model.id,sources):item)}));
 return {...model,days,sources:[...sources.values()]};
}
