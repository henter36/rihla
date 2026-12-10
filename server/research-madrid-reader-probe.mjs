// Operator-only check of the real HTTPS reader against configured Madrid
// sources. No model, keys, database, redirects, bookings or approval.
import {approvedURL,fetchPublicPage} from './research-source-inspection.mjs';
const targets=Object.freeze([
 'https://www.madrid.es/',
 'https://www.esmadrid.com/',
 'https://www.museothyssen.org/',
 'https://www.mataderomadrid.org/',
 'https://madrid.es/',
 'https://esmadrid.com/',
 'https://museothyssen.org/',
 'https://mataderomadrid.org/',
 'https://www.visitmadrid.es/en/what-to-do/culture-in-madrid-art-history-and-traditions/museums',
 'https://museoreinasofia.es/visita/horarios-tarifas/',
 'https://www.museoreinasofia.es/en/visit/main-site/',
 'https://www.patrimonionacional.es/visita/palacio-real-de-madrid',
 'https://www.teatroreal.es/es',
 'https://www.teatrocircoprice.es/programacion',
 'https://www.teatroespanol.es/programacion',
 'https://www.condeduquemadrid.es/',
 'https://www.spain.info/es/destino/madrid/'
]);
const knownFailures=new Set(['HOST_NOT_APPROVED','NON_PUBLIC_ADDRESS','DNS_TIMEOUT','TIMEOUT','HOST_MISMATCH','REDIRECT_NOT_FOLLOWED','HTTP_NON_200','UNSUPPORTED_CONTENT_TYPE','UNSUPPORTED_ENCODING','PAGE_TOO_LARGE','ENOTFOUND','EAI_AGAIN','ECONNRESET','ECONNREFUSED','ETIMEDOUT','ABORT_ERR','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID']);
async function probeHost(host,hosts,execute,reader,clock){
 const url=targets.find(u=>new URL(u).hostname===host);
 if(!url||!approvedURL(url,hosts))return {hostname:host,status:'NO_CONFIGURED_PROBE'};
 if(!execute)return {hostname:host,status:'planned',url};
 const started=clock();
 try{
  const page=await reader(url,{hosts});
  return {hostname:host,url,status:'retrieved',format:page.format,bytes:page.bytes.length,elapsedMs:clock()-started};
 }catch(e){
  return {hostname:host,url,status:'unavailable',code:knownFailures.has(e?.code)?e.code:'SOURCE_READ_FAILED',elapsedMs:clock()-started};
 }
}
export async function probeMadridReader(hosts,{execute=false,reader=fetchPublicPage,clock=Date.now}={}){
 if(!(hosts instanceof Set)||!hosts.size||hosts.size>30)throw new TypeError('APPROVED_HOSTS_REQUIRED');
 // Deliberately serial: this operator diagnostic must not fan out network
 // requests across all hosts at once. Preserve the existing read policy.
 const rows=await [...hosts].sort((a,b)=>a.localeCompare(b,'en')).reduce(async(pending,host)=>{
  const collected=await pending;
  collected.push(await probeHost(host,hosts,execute,reader,clock));
  return collected;
 },Promise.resolve([]));
 return {status:execute?'reader_checked':'plan_only',modelRequests:0,redirectsFollowed:false,configuredHosts:hosts.size,retrieved:rows.filter(r=>r.status==='retrieved').length,results:rows,availabilityConfirmed:false};
}
