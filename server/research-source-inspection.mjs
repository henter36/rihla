import {candidateBudget} from './research-model-budget.mjs';
import {DEFAULT_SOURCE_REQUESTS,MAX_SOURCE_REQUESTS} from './research-source-budget.mjs';
import {structuredVenue} from './activity-identity.mjs';
import {reportedOrganizers} from './research-organizer-evidence.mjs';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { createHash } from 'node:crypto';
import { htmlTextBlocks,pdfTextBlocks,findTextEvidence } from './research-source-text.mjs';

const MAX_BYTES=1024*1024,MAX_PDF_BYTES=5*1024*1024;
const clean=s=>typeof s==='string'?s.trim().replace(/\s+/g,' '):'';
const norm=s=>clean(s).normalize('NFKC').toLocaleLowerCase('en');
const types=n=>Array.isArray(n?.['@type'])?n['@type']:[n?.['@type']];
const schemaType=s=>typeof s==='string'?s.replace(/^https?:\/\/schema\.org\//,''):'';
const tail=/\n\s*(?:Notes\s*(?:\/|:)|If you want|Important notes|ملاحظات مهمة)/i;
const sha=s=>createHash('sha256').update(s).digest('hex');

// Exact user-configured host allowlist, no wildcard/subdomain inheritance.
// Do not fetch credentials, redirects, IP-literal or arbitrary untrusted URLs.
export function approvedURL(raw,hosts){
 try{
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.username||u.password||u.port||!hosts.has(u.hostname)||!/[a-z]/i.test(u.hostname)||u.hostname.includes(':'))return null;
  u.hash='';
  for(const k of [...u.searchParams.keys()])if(/^utm_/i.test(k))u.searchParams.delete(k);
  return u.href;
 }catch{return null;}
}
export function publicIPv4(ip){
 if(typeof ip!=='string'||!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip))return false;
 const [a,b,c,d]=ip.split('.').map(Number);
 if([a,b,c,d].some(n=>n>255))return false;
 return !(a===0||a===10||a===127||a>=224||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&(b===168||b===0||b===88&&c===99))||(a===198&&(b===18||b===19||b===51&&c===100))||(a===203&&b===0&&c===113));
}
const coded=(code)=>Object.assign(new Error(code),{code});
export async function fetchPublicPage(url,{hosts,timeoutMs=12000}={}){
 const target=approvedURL(url,hosts??new Set());if(!target)throw coded('HOST_NOT_APPROVED');
 const u=new URL(target),signal=AbortSignal.timeout(timeoutMs);
 let timer;
 const rows=await Promise.race([lookup(u.hostname,{all:true,family:4}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(coded('DNS_TIMEOUT')),timeoutMs)})]).finally(()=>clearTimeout(timer));
 if(!rows.length||rows.some(r=>!publicIPv4(r.address)))throw coded('NON_PUBLIC_ADDRESS');
 if(signal.aborted)throw coded('TIMEOUT');
 const address=rows[0].address;
 // Pin DNS to the checked public address; TLS still verifies the original host.
 return new Promise((resolve,reject)=>{
  const req=https.request(u,{method:'GET',family:4,agent:false,signal,lookup:(hostname,options,cb)=>{
   if(hostname!==u.hostname)return cb(coded('HOST_MISMATCH'));
   if(options?.all)return cb(null,[{address,family:4}]);cb(null,address,4);
  },headers:{Accept:'text/html,application/xhtml+xml,application/pdf','Accept-Encoding':'identity','User-Agent':'RIHLA-Research/0.1 (source review)'}},res=>{
   if(res.statusCode!==200){res.destroy();return reject(coded(res.statusCode>=300&&res.statusCode<400?'REDIRECT_NOT_FOLLOWED':'HTTP_NON_200'));}
   const contentType=String(res.headers['content-type']??'').toLowerCase();
   const pdf=/^application\/pdf(?:;|$)/.test(contentType);
   if(!pdf&&!/^(text\/html|application\/xhtml\+xml)(?:;|$)/.test(contentType)){res.destroy();return reject(coded('UNSUPPORTED_CONTENT_TYPE'));}
   const limit=pdf?MAX_PDF_BYTES:MAX_BYTES;
   if(res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'){res.destroy();return reject(coded('UNSUPPORTED_ENCODING'));}
   let size=0;const chunks=[];
   res.on('data',c=>{size+=c.length;if(size>limit){res.destroy(coded('PAGE_TOO_LARGE'));return;}chunks.push(c);});
   res.on('error',reject);
   res.on('end',()=>{const bytes=Buffer.concat(chunks);resolve({url:target,format:pdf?'pdf':'html',bytes,...(pdf?{}:{html:bytes.toString('utf8')}),retrievedAt:new Date().toISOString()});});
  });
  req.on('error',reject);req.end();
 });
}

function jsonLdEvents(html){
 const events=[];
 const visit=(n,depth=0)=>{
  if(depth>8||events.length>=100||!n||typeof n!=='object')return;
  if(Array.isArray(n)){for(const x of n.slice(0,100))visit(x,depth+1);return;}
  if(types(n).some(t=>/^(?:Event|MusicEvent|Festival|TheaterEvent|ExhibitionEvent|SportsEvent|FoodEvent|ChildrensEvent|DanceEvent|EducationEvent|BusinessEvent|SocialEvent|ComedyEvent|LiteraryEvent|ScreeningEvent|VisualArtsEvent)$/.test(schemaType(t))))events.push(n);
  if(n['@graph'])visit(n['@graph'],depth+1);
 };
 for(const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)){
  if(!/\btype\s*=\s*(?:"application\/ld\+json"|'application\/ld\+json'|application\/ld\+json(?=\s|$))/i.test(m[1]))continue;
  try{visit(JSON.parse(m[2]));}catch{}
 }
 return events;
}
const locName=n=>typeof n==='string'?n:n?.name;
function localDateTime(value,zone){
 // No timezone guessing. Dates without explicit time/offset stay unresolved.
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(Date.parse(value)))return null;
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value)).map(p=>[p.type,p.value]));
 return {date:parts.year+'-'+parts.month+'-'+parts.day,time:parts.hour+':'+parts.minute};
}
export function inspectPage(page,card,input,zone){
 const html=page.html;
 if(typeof html!=='string'||html.length>MAX_BYTES)return {status:'unsupported_page'};
 // Do not collapse parenthetical alternatives or multiple event identities.
 const events=jsonLdEvents(html).filter(e=>norm(e.name)===norm(card.name)&&norm(locName(e.location))===norm(card.place));
 if(!events.length)return {status:'no_exact_structured_event_match',matchedEvents:[]};
 const matchedEvents=events.slice(0,10).map(e=>{
  const start=localDateTime(e.startDate,zone),end=localDateTime(e.endDate,zone);
  const state=schemaType(e.eventStatus),cancelled=['EventCancelled','EventPostponed','EventRescheduled','EventMovedOnline'].includes(state);
  const sameDay=!!start&&!!end&&start.date===end.date&&end.time>start.time;
  const within=!!start&&start.date>=input.startDate&&start.date<=input.endDate;
  const offer=Array.isArray(e.offers)?null:e.offers;
  const price=offer&&typeof offer.priceCurrency==='string'&&/^[A-Z]{3}$/.test(offer.priceCurrency)&&/^\d+(?:\.\d{1,2})?$/.test(String(offer.price??''))?{amount:String(offer.price),currency:offer.priceCurrency}:null;
  return {name:e.name,place:locName(e.location),venue:structuredVenue(e.location),organizers:reportedOrganizers(e.organizer),...(typeof e.description==='string'&&e.description.length<=1000?{description:e.description}:{}),startDate:typeof e.startDate==='string'?e.startDate:null,endDate:typeof e.endDate==='string'?e.endDate:null,eventStatus:state||null,localStart:start,localEnd:end,reportedPrice:price,usableFixedWindow:!cancelled&&sameDay&&within,requiresReview:cancelled||!sameDay||!within,bookingConfirmed:false};
 });
 return {status:'structured_event_matched',matchedEvents};
}

// A direct page hit is distinct from organizer authority. Never overwrite the
// itinerary, source review, exclusions or booking state from this module.
export function candidateSourceUrls(card,hosts){
 const sources=[...(card?.sources??[]),...(card?.sourceReview?.observations??[]).filter(o=>!tail.test(o.evidence??'')).flatMap(o=>o.sources??[])];
 return [...new Set(sources.map(s=>approvedURL(s.url,hosts)).filter(Boolean))];
}
function sourceJobs(saved,hosts){
 const cards=[...saved.result.cards,...(saved.result.supplementalCandidates??[])].slice(0,candidateBudget(saved.modelBudgetProfile).total),jobs=new Map(),skipped=[];
 for(const c of cards){
  const sources=[...(c.sources??[]),...(c.sourceReview?.observations??[]).filter(o=>!tail.test(o.evidence??'')).flatMap(o=>o.sources??[])];
  for(const source of sources){
   const url=approvedURL(source.url,hosts);
   if(!url){skipped.push({activityId:c.id,reason:'HOST_NOT_APPROVED'});continue;}
   if(!jobs.has(url))jobs.set(url,new Map());
   jobs.get(url).set(c.id,c);
  }
 }
 return {jobs,skipped};
}
async function inspectSourceJob(url,related,{hosts,fetchPage,remaining,deadline,input,zone}){
   const page=await fetchPage(url,{hosts,timeoutMs:Math.min(12000,remaining)});
   if(page.url!==url)throw coded('INVALID_PAGE_RESULT');
   const pdf=page.format==='pdf';
   if(pdf?(!Buffer.isBuffer(page.bytes)||page.bytes.length>MAX_PDF_BYTES):(typeof page.html!=='string'||Buffer.byteLength(page.html)>MAX_BYTES))throw coded('INVALID_PAGE_RESULT');
   const timeLeft=deadline-Date.now();
   const extracted=pdf?(timeLeft>0?pdfTextBlocks(page.bytes,{timeoutMs:timeLeft}):{status:'parse_budget_exhausted',format:'pdf',blocks:[]}):htmlTextBlocks(page.html);
   return {url,format:pdf?'pdf':'html',retrievedAt:page.retrievedAt,sha256:sha(page.bytes??page.html),status:'retrieved',textExtraction:{status:extracted.status,pageLimit:extracted.pageLimit??null,truncated:extracted.truncated??false,blocks:extracted.blocks.length},activities:[...related.values()].map(c=>({activityId:c.id,...(pdf?{status:'pdf_text_only',matchedEvents:[]}:inspectPage(page,c,input,zone)),textEvidence:findTextEvidence(extracted,c)}))};
}
export async function inspectSources(saved,{hosts,fetchPage=fetchPublicPage,maxPages=DEFAULT_SOURCE_REQUESTS,deadlineMs=60000,onlyUrls}={}){
 if(!(hosts instanceof Set)||!hosts.size)throw coded('APPROVED_HOSTS_REQUIRED');
 if(!saved?.input?.planning?.zone||!Array.isArray(saved.result?.cards))throw coded('INVALID_SAVED_RESEARCH');
 const input=saved.input,zone=input.planning.zone;new Intl.DateTimeFormat('en',{timeZone:zone}).resolvedOptions();
 const {jobs,skipped}=sourceJobs(saved,hosts);
 // A targeted pass can choose only already-attributed, approved URLs.
 // Keep all related cards for the selected page; a shared page is read once.
 const selected=Array.isArray(onlyUrls)?[...new Set(onlyUrls)].filter(u=>jobs.has(u)).map(u=>[u,jobs.get(u)]):jobs;
 const pageLimit=Number.isSafeInteger(maxPages)?Math.min(MAX_SOURCE_REQUESTS,Math.max(0,maxPages)):0;
 const pages=[],started=Date.now();let requests=0;
 for(const [url,related] of selected){
  const remaining=deadlineMs-(Date.now()-started);
  if(requests>=pageLimit||remaining<=0){skipped.push({url,reason:'REQUEST_BUDGET_EXHAUSTED'});continue;}
  requests++;
  try{
   pages.push(await inspectSourceJob(url,related,{hosts,fetchPage,remaining,deadline:started+deadlineMs,input,zone}));
  }catch(e){pages.push({url,status:'unavailable',reason:typeof e?.code==='string'&&/^[A-Z_]{1,50}$/.test(e.code)?e.code:'FETCH_FAILED'});}
 }
 return {status:'direct_source_inspection',providerRequests:0,sourceRequests:requests,canApprove:false,pages,skipped,summary:{retrieved:pages.filter(p=>p.status==='retrieved').length,matchedActivities:[...new Set(pages.flatMap(p=>(p.activities??[]).filter(a=>a.status==='structured_event_matched').map(a=>a.activityId)))].length,textEvidenceActivities:[...new Set(pages.flatMap(p=>(p.activities??[]).filter(a=>a.textEvidence?.status==='text_evidence_found').map(a=>a.activityId)))].length,pdfRetrieved:pages.filter(p=>p.status==='retrieved'&&p.format==='pdf').length,pdfParsed:pages.filter(p=>p.format==='pdf'&&p.textExtraction?.status==='text_extracted').length},note:'جلب HTML وPDF من النطاقات المسموح بها. أدلة النص والجداول مرشحات مراجعة وليست مواعيد مؤكدة. PDF النصي يحتاج Poppler محليًا؛ الصور والإحالات لا تعالج. لا تعديل للبرنامج.'};
}
