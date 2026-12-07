// Staff-only read-only operational summaries, on the admin listener.
const pathAudit=/^\/admin\/itineraries\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/audit$/;
function reply(res,status,data){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
 res.end(JSON.stringify(data));
}
export function createAdminGenerationHandler({resolvePrincipal,service}={}){
 if(typeof resolvePrincipal!=='function'||!service)throw Error('ADMIN_GENERATION_AUTH_REQUIRED');
 return (req,res)=>{
  try{
   if(['cross-site','same-site'].includes(req.headers['sec-fetch-site']))return reply(res,403,{error:'FORBIDDEN'});
   const p=resolvePrincipal(req);
   if(!p||typeof p.id!=='string'||!p.id)return reply(res,401,{error:'UNAUTHORIZED'});
   if(!Array.isArray(p.roles)||!p.roles.includes('metrics_read'))return reply(res,403,{error:'FORBIDDEN'});
   if(req.method!=='GET')return reply(res,405,{error:'METHOD_NOT_ALLOWED'});
   const url=new URL(req.url,'http://localhost');
   if(url.pathname==='/admin/generation-quality'){
    const range=url.searchParams.get('range')??'7d';
    if(!['1d','7d','30d'].includes(range)||[...url.searchParams.keys()].some(k=>k!=='range')||url.searchParams.getAll('range').length>1)return reply(res,400,{error:'INVALID_RANGE'});
    return reply(res,200,service.quality(range));
   }
   const m=pathAudit.exec(url.pathname);
   if(!m||url.search||url.pathname!==req.url)return reply(res,404,{error:'NOT_FOUND'});
   const audit=service.read(m[1]);
   return audit?reply(res,200,audit):reply(res,404,{error:'NOT_FOUND'});
  }catch{return reply(res,503,{error:'GENERATION_AUDIT_UNAVAILABLE'})}
 };
}
