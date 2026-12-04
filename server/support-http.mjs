// #19: local support HTTP adapter. The authenticated principal is resolved
// by the server, never from request payloads or role headers.
// No production listener or external identity provider is configured here.
const fail=code=>Object.assign(Error(code),{code});
const roles=(p,r)=>Array.isArray(p?.roles)&&p.roles.includes(r);
const allowedKeys=(b,keys)=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).every(k=>keys.includes(k));
const caseId=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x);
const statusFor=code=>{
 if(['SUPPORT_FORBIDDEN','SUPPORT_TRIP_NOT_FOUND'].includes(code))return 404;
 if(['SUPPORT_INPUT_INVALID','SUPPORT_STAFF_INVALID','SUPPORT_BODY_INVALID'].includes(code))return 400;
 if(['SUPPORT_CASE_ALREADY_OPEN','SUPPORT_CASE_NOT_ASSIGNABLE','SUPPORT_CASE_INACTIVE','SUPPORT_REPAIR_STALE','SUPPORT_REPAIR_PROTECTED','SUPPORT_REPAIR_BLOCKED','SUPPORT_REPAIR_UNAVAILABLE','SUPPORT_REPAIR_CAPACITY'].includes(code))return 409;
 if(typeof code==='string'&&(/^(ROUTE_|TRANSIT_|OVERNIGHT_|PROTECTED_ACTIVITY_CHANGED|ACTIVE_DAY_REPLAN_REQUIRED|AMBIGUOUS_LOCAL_TIME|NONEXISTENT_LOCAL_TIME|INVALID_TIME_ZONE|LOCAL_TIME_INVALID)/.test(code)))return 409;
 return 503;
};
function reply(res,status,data){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(data));
}
async function body(req,limit=8192){
 const chunks=[];let size=0;
 for await(const chunk of req){
  size+=chunk.length;if(size>limit)throw fail('SUPPORT_BODY_INVALID');chunks.push(chunk);
 }
 try{
  const b=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');
  if(!allowedKeys(b,Object.keys(b??{})))throw Error();
  return b;
 }catch{throw fail('SUPPORT_BODY_INVALID')}
}
export function createSupportHandler({cases,resolvePrincipal}={}){
 if(!cases||typeof resolvePrincipal!=='function')throw fail('SUPPORT_HANDLER_CONFIG_INVALID');
 return async function handle(req,res){
  try{
   const raw=String(req.url??'');
   if(!raw.startsWith('/')||raw.startsWith('//'))return reply(res,404,{error:'NOT_FOUND'});
   const path=new URL(raw,'http://localhost').pathname;
   if(path!==raw||!path.startsWith('/support/'))return reply(res,404,{error:'NOT_FOUND'});
   let principal=resolvePrincipal(req);
   if(!principal)return reply(res,401,{error:'UNAUTHORIZED'});
   const get=req.method==='GET',post=req.method==='POST';
   // Resolve again after consuming a body, since the session may have expired
   // or been disabled while it was being transmitted.
   const readBody=async (keys,limit)=>{
    const b=await body(req,limit);const live=resolvePrincipal(req);
    if(!live||live.id!==principal.id)throw fail('SUPPORT_SESSION_EXPIRED');
    principal=live;if(!allowedKeys(b,keys))throw fail('SUPPORT_INPUT_INVALID');return b;
   };
   if(path==='/support/me'&&get)return reply(res,200,{id:principal.id,roles:principal.roles});
   if(path==='/support/cases'){
    if(get)return reply(res,200,{cases:cases.list(principal)});
    if(post){const b=await readBody(['tripId','category','allowProposal','duration']);return reply(res,201,cases.request(principal,b))}
    return reply(res,404,{error:'NOT_FOUND'});
   }
   const parts=path.split('/');
   if(parts[2]!=='cases'||!caseId(parts[3])||parts.length>6)return reply(res,404,{error:'NOT_FOUND'});
   const id=parts[3],action=parts[4];
   if(parts.length===6){
    const repairId=parts[5];if(!caseId(repairId))return reply(res,404,{error:'NOT_FOUND'});
    if(action==='repair-route-review'){
     if(get)return reply(res,200,cases.repairRouteTemplate(principal,id,repairId));
     if(post){
      const b=await readBody(['tripId','baseRevision','fingerprint','days'],262144);
      const result=await cases.reviewRepairRoute(principal,id,repairId,b);
      const live=resolvePrincipal(req);
      if(!live||live.id!==principal.id||!roles(live,'traveler'))return reply(res,401,{error:'UNAUTHORIZED'});
      return reply(res,result.canApprove?200:422,result);
     }
    }
    if(action==='repair-approve'&&post){const b=await readBody(['reviewId','acceptRepair']);return reply(res,200,cases.approveRepair(principal,id,repairId,b))}
    return reply(res,404,{error:'NOT_FOUND'});
   }
   if(get&&!action){
    const c=cases.get(principal,id);return c?reply(res,200,c):reply(res,404,{error:'NOT_FOUND'});
   }
   if(get&&action==='schedule')return reply(res,200,cases.readSchedule(principal,id));
   if(get&&action==='diagnosis')return reply(res,200,cases.diagnoseSchedule(principal,id));
   if(get&&['history','access-history'].includes(action)){
    const c=cases.get(principal,id);
    if(!roles(principal,'support_audit')&&!(roles(principal,'traveler')&&c?.ownerId===principal.id))return reply(res,404,{error:'NOT_FOUND'});
    return reply(res,200,{events:action==='history'?cases.history(principal,id):cases.accessHistory(principal,id)});
   }
   if(get&&action==='repair-progress')return reply(res,200,cases.repairProgress(principal,id));
   if(action==='repairs'){
    if(get)return reply(res,200,{repairs:cases.listRepairs(principal,id)});
    if(post){const b=await readBody(['kind','baseRevision','dayAlias','itemAlias','reason','start']);return reply(res,201,cases.proposeRepair(principal,id,b))}
   }
   if(post&&action==='repair-decision'){
    const b=await readBody(['repairId','decision','baseRevision']);
    return reply(res,200,cases.decideRepair(principal,id,b));
   }
   if(post&&action==='assign'){
    const b=await readBody(['staffId','priority']);
    return reply(res,200,cases.assign(principal,id,b.staffId,{priority:b.priority}));
   }
   if(post&&['close','revoke'].includes(action)){
    await readBody([]);return reply(res,200,cases.end(principal,id,action));
   }
   return reply(res,404,{error:'NOT_FOUND'});
  }catch(e){
   if(e?.code==='SUPPORT_SESSION_EXPIRED')return reply(res,401,{error:'UNAUTHORIZED'});
   const status=statusFor(e?.code);
   return reply(res,status,{error:status===404?'NOT_FOUND':status===503?'SUPPORT_UNAVAILABLE':e.code});
  }
 };
}
