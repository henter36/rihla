// Administrative metrics are read-only; identity is supplied by a trusted staff resolver.
import {auditWindow} from './quality-ledger.mjs';
import {usageStatus} from './provider-usage.mjs';
const names={places:'الأماكن',routes:'المسارات',openai:'البحث والاستخلاص',weather:'الطقس'};
const alert=(kind,severity,text,source,now)=>({kind,severity,text,source,checkedAt:new Date(now).toISOString()});
function quotaAlerts(status,now){
 if(!Array.isArray(status?.providers)){throw Error('USAGE_STATUS_INVALID')}
 return status.providers.flatMap(p=>{
  if(!Object.hasOwn(names,p.provider)||!Number.isSafeInteger(p.limit)||p.limit<0||!Number.isSafeInteger(p.attempts)||p.attempts<0){throw Error('USAGE_STATUS_INVALID')}
  if(p.limit===0){return []}
  if(p.attempts>=p.limit){return [alert('quota_exhausted','danger','بلغ مزود '+names[p.provider]+' سقف الطلبات اليومي.','usageStatus',now)]}
  if(p.attempts/p.limit>=0.8){return [alert('quota_near_limit','warning','اقترب مزود '+names[p.provider]+' من سقف الطلبات اليومي.','usageStatus',now)]}
  return [];
 });
}
export function readAdminMetrics({range='7d',now=Date.now(),qualityLedger,readUsage=()=>usageStatus(process.env,now)}={}){
 auditWindow(range,now);
 const metrics={errorsPer100Stops:null,costPerPlanSar:null,bookingExtractionAccuracy:null,tripsUsingNowPct:null},alerts=[];
 let qualityAudit=null;
 if(qualityLedger){
  try{
   const q=qualityLedger.summarize(range,now);
   metrics.errorsPer100Stops=q.metric;qualityAudit=q.coverage;
   if(q.coverage.incompleteStops>0){alerts.push(alert('quality_incomplete_sample','warning','توجد محطات لم تكتمل أدلتها؛ استبعدت من مقام مؤشر الأخطاء.','quality_stop_audits',now))}
  }catch{
   alerts.push(alert('quality_measurement_unavailable','warning','تعذر قراءة سجل قياس الجودة.','quality_stop_audits',now));
  }
 }
 try{
  alerts.push(...quotaAlerts(readUsage(),now));
 }catch{
  alerts.push(alert('usage_measurement_unavailable','warning','تعذر قراءة حالة سقوف الطلبات.','usageStatus',now));
 }
 return {range,generatedAt:new Date(now).toISOString(),metrics,qualityAudit,alerts};
}
function reply(res,status,data){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
 res.end(JSON.stringify(data));
}
export function createAdminMetricsHandler({resolvePrincipal,qualityLedger,readUsage,clock=Date.now}={}){
 if(typeof resolvePrincipal!=='function'){throw Error('ADMIN_METRICS_AUTH_REQUIRED')}
 return (req,res)=>{
  try{
   const url=new URL(req.url,'http://localhost');
   if(url.pathname!=='/admin/metrics'){return reply(res,404,{error:'NOT_FOUND'})}
   if(['cross-site','same-site'].includes(req.headers['sec-fetch-site'])){return reply(res,403,{error:'FORBIDDEN'})}
   const p=resolvePrincipal(req);
   if(!p||typeof p.id!=='string'||!p.id){return reply(res,401,{error:'UNAUTHORIZED'})}
   if(!Array.isArray(p.roles)||!p.roles.includes('metrics_read')){return reply(res,403,{error:'FORBIDDEN'})}
   if(req.method!=='GET'){return reply(res,405,{error:'METHOD_NOT_ALLOWED'})}
   if([...url.searchParams.keys()].some(k=>k!=='range')||url.searchParams.getAll('range').length>1){return reply(res,400,{error:'INVALID_RANGE'})}
   const range=url.searchParams.get('range')??'7d';
   if(!['1d','7d','30d'].includes(range)){return reply(res,400,{error:'INVALID_RANGE'})}
   return reply(res,200,readAdminMetrics({range,now:clock(),qualityLedger,readUsage}));
  }catch{
   return reply(res,503,{error:'METRICS_UNAVAILABLE'});
  }
 };
}
