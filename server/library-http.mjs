import {prioritizeRecommendations} from './library-priorities.mjs';
// Internal administrative API; authentication is supplied by a trusted
// session directory, never by user-controlled role headers or body fields.
const fail=code=>Object.assign(Error(code),{code});
const allowed=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const roles=['library_editor','library_approver','library_audit','evidence_editor','evidence_approver','image_editor','image_approver'];
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
function reply(res,status,data,close=false){
 if(res.destroyed||res.writableEnded)return;
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...(close?{'Connection':'close'}:{})});
 res.end(JSON.stringify(data));
}
function body(req,keys,timeoutMs){
 if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']??''))throw fail('LIBRARY_BODY_INVALID');
 if(req.headers['content-encoding']!==undefined)throw fail('LIBRARY_BODY_INVALID');
 const length=req.headers['content-length'];
 if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>65536))throw fail('LIBRARY_BODY_TOO_LARGE');
 // Absolute deadline (not reset by sending one byte). Stop buffering
 // immediately on overflow and close the connection after the response.
 return new Promise((resolve,reject)=>{
  let size=0,settled=false;const chunks=[];
  const timer=setTimeout(()=>finish(fail('LIBRARY_BODY_TIMEOUT')),timeoutMs);timer.unref();
  function cleanup(){clearTimeout(timer);req.off('data',data);req.off('end',end);req.off('aborted',aborted);req.off('error',aborted)}
  function finish(error,value){
   if(settled){
    return;
   }
   settled=true;cleanup();
   if(error){req.pause();reject(error)}else resolve(value);
  }
  function data(c){
   size+=c.length;
   if(size>65536){
    return finish(fail('LIBRARY_BODY_TOO_LARGE'));
   }
   chunks.push(c);
  }
  function end(){
   let b;try{b=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))}catch{return finish(fail('LIBRARY_BODY_INVALID'))}
   if(!allowed(b,keys))return finish(fail('LIBRARY_BODY_INVALID'));
   finish(null,b);
  }
  function aborted(){finish(fail('LIBRARY_BODY_ABORTED'))}
  req.on('data',data);req.once('end',end);req.once('aborted',aborted);req.once('error',aborted);
  if(req.destroyed)aborted();
 });
}
export function createLibraryHandler({index,ledger,review,resolvePrincipal,bodyTimeoutMs=10000,maxActiveBodies=16}={}){
 if(!index||!ledger||!review||typeof resolvePrincipal!=='function'||!Number.isInteger(bodyTimeoutMs)||bodyTimeoutMs<100||bodyTimeoutMs>30000||!Number.isInteger(maxActiveBodies)||maxActiveBodies<1||maxActiveBodies>64)throw fail('LIBRARY_HANDLER_CONFIG_INVALID');
 let activeBodies=0;
 const hasAccess=p=>typeof p?.id==='string'&&Array.isArray(p.roles)&&p.roles.some(r=>roles.includes(r));
 const lists={
  sources:p=>index.sourceOptions(p),
  imagegrants:p=>index.imageGrantOptions(p),
  quality:p=>index.qualityReport(p),
  recommendations:p=>ledger.reviewQueue(p),
  priorities:p=>{const q=ledger.reviewQueue(p);return prioritizeRecommendations(q,index.recommendationContext(p,q.items))},
  drafts:p=>({items:index.listDrafts(p)}),
  identities:p=>({items:index.listIdentityLinks(p)}),
  exclusions:p=>index.listExclusions(p),
  evidence:p=>({items:index.listEvidence(p)}),
  badges:p=>({items:index.listBadges(p)}),
  images:p=>({items:index.listImages(p)}),
  partnermatches:p=>index.listPartnerMatches(p),
  audit:p=>({items:index.reviewHistory(p)})
 };
 const creates={
  evidenceoptions:[['itemId','kind'],(p,b)=>index.badgeEvidenceOptions(p,b)],
  catalog:[['query','destination','kind','status','offset','limit'],(p,b)=>index.listCatalog(p,b)],
  drafts:[['version','venues','sessions'],(p,b)=>index.stageDraft(p,b)],
  batches:[['version','venues','sessions'],(p,b)=>index.stageBatch(p,b)],
  recommendations:[['publicId'],(p,b)=>review.stage(p,b.publicId)],
  identities:[['leftId','rightId','basis'],(p,b)=>index.proposeIdentityLink(p,b)],
  partnermatches:[['itemId','partnerId','productRef','dossierRef'],(p,b)=>index.stagePartnerMatch(p,b)],
  exclusions:[['itemId','reason','until'],(p,b)=>index.proposeExclusion(p,b)],
  evidence:[['itemId','kind','scope','occurredAt','basis','dossierRef'],(p,b)=>index.submitEvidence(p,b)],
  badges:[['itemId','kind','evidenceRef','reason'],(p,b)=>index.proposeBadge(p,b)],
  images:[['itemId','grantId','url','sourceUrl','attribution','dossierRef','quality','expiresAt'],(p,b)=>index.proposeImage(p,b)]
 };
 const decisions={
  drafts:[['decision','reason','acknowledgeMatches','conflictReviewToken'],(p,id,b)=>index.decideDraft(p,id,b)],
  identities:[['decision','confirmSameEntity'],(p,id,b)=>index.decideIdentityLink(p,id,b)],
  partnermatches:[['decision','confirmMatch'],(p,id,b)=>index.decidePartnerMatch(p,id,b)],
  exclusions:[['decision','confirmScope'],(p,id,b)=>index.decideExclusion(p,id,b)],
  evidence:[['decision','confirmDossierReviewed'],(p,id,b)=>index.decideEvidence(p,id,b)],
  badges:[['decision','confirmEvidence'],(p,id,b)=>index.decideBadge(p,id,b)],
  images:[['decision','confirmRights','confirmIdentity'],(p,id,b)=>index.decideImage(p,id,b)]
 };
 const revokes={partnermatches:(p,id)=>index.revokePartnerMatch(p,id),identities:(p,id)=>index.unlinkIdentity(p,id),exclusions:(p,id)=>index.revokeExclusion(p,id),evidence:(p,id)=>index.revokeEvidence(p,id),badges:(p,id)=>index.revokeBadge(p,id),images:(p,id)=>index.revokeImage(p,id)};
 return async function handle(req,res){
  try{
   const path=String(req.url??'');
   if(!/^\/library\/[a-z]+(?:\/[a-f0-9-]{36}\/(?:decision|revoke))?$/.test(path))return reply(res,404,{error:'NOT_FOUND'});
   // No ambient cookie authority or cross-site browser calls. The trusted
   // resolver still owns token validation and revocation.
   if(req.headersDistinct?.authorization?.length!==1||!/^Bearer [a-f0-9]{64}$/.test(req.headers.authorization??''))return reply(res,401,{error:'UNAUTHORIZED'},req.method==='POST');
   if(req.headers['sec-fetch-site']==='cross-site'||req.headers['sec-fetch-site']==='same-site')return reply(res,403,{error:'FORBIDDEN'},true);
   let p=resolvePrincipal(req);
   if(!p)return reply(res,401,{error:'UNAUTHORIZED'},req.method==='POST');
   if(!hasAccess(p))return reply(res,404,{error:'NOT_FOUND'},req.method==='POST');
   const [, ,resource,id,action]=path.split('/');
   if(req.method==='GET'&&!id){
    if(resource==='me')return reply(res,200,{id:p.id,roles:p.roles.filter(r=>roles.includes(r))});
    if(Object.hasOwn(lists,resource))return reply(res,200,lists[resource](p));
   }
   if(req.method!=='POST')return reply(res,404,{error:'NOT_FOUND'});
   const read=async keys=>{
    if(activeBodies>=maxActiveBodies)throw fail('LIBRARY_BODY_BUSY');
    const originalId=p.id;let b;activeBodies++;
    try{b=await body(req,keys,bodyTimeoutMs)}finally{activeBodies--}
    const live=resolvePrincipal(req);
    if(!live||live.id!==originalId)throw fail('LIBRARY_SESSION_EXPIRED');
    if(!hasAccess(live))throw fail('LIBRARY_FORBIDDEN');
    p=live;return b;
   };
   if(!id&&Object.hasOwn(creates,resource)){
    const [keys,fn]=creates[resource],b=await read(keys);return reply(res,['catalog','evidenceoptions'].includes(resource)?200:201,fn(p,b));
   }
   if(uuid(id)&&action==='decision'&&Object.hasOwn(decisions,resource)){
    const [keys,fn]=decisions[resource],b=await read(keys);return reply(res,200,fn(p,id,b));
   }
   if(uuid(id)&&action==='revoke'&&Object.hasOwn(revokes,resource)){
    await read([]);return reply(res,200,revokes[resource](p,id));
   }
   return reply(res,404,{error:'NOT_FOUND'});
  }catch(e){
   const c=e?.code??'';
   if(c==='LIBRARY_BODY_TOO_LARGE')return reply(res,413,{error:c},true);
   if(c==='LIBRARY_BODY_TIMEOUT')return reply(res,408,{error:c},true);
   if(c==='INDEX_BUSY')return reply(res,503,{error:'LIBRARY_BUSY'});
   if(c==='LIBRARY_BODY_BUSY')return reply(res,429,{error:c},true);
   if(c==='LIBRARY_BODY_ABORTED')return;
   if(c==='LIBRARY_BODY_INVALID')return reply(res,400,{error:c},true);
   if(c==='LIBRARY_SESSION_EXPIRED')return reply(res,401,{error:'UNAUTHORIZED'});
   if(typeof c==='string'&&(/_FORBIDDEN$/.test(c)||c==='INDEX_SELF_APPROVAL_FORBIDDEN'))return reply(res,403,{error:'FORBIDDEN'});
   if(typeof c==='string'&&(/^LIBRARY_BODY_INVALID$|^(INDEX|IMAGE|RECOMMENDATION)_[A-Z_]*INVALID$/.test(c)))return reply(res,400,{error:c});
   if(typeof c==='string'&&/^(INDEX|IMAGE|RECOMMENDATION)_[A-Z_]*(STALE|CONFLICT|REQUIRED|UNAVAILABLE|DUPLICATE|EXPIRED|PENDING|CAPACITY|ALREADY_EXISTS|ALREADY_LINKED|NOT_AUTHORIZED|EXCLUDED)$/.test(c))return reply(res,409,{error:c});
   return reply(res,503,{error:'LIBRARY_UNAVAILABLE'});
  }
 };
}
