// Isolated synthetic admin fixture. No production listener, private trips,
 // real licenses, provider keys or external network calls.
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openSessions} from './account-sessions.mjs';
import {openFixturePublicIndex as openPublicIndex} from './public-index.mjs';
import {openRecommendationLedger} from './recommendation-ledger.mjs';
import {createRecommendationReview} from './recommendation-review.mjs';
import {createLibraryHandler} from './library-http.mjs';
export function createLibraryFixture({clock=()=>Date.parse('2027-01-03T12:00:00Z'),bodyTimeoutMs,maxActiveBodies}={}){
 const root=mkdtempSync(join(tmpdir(),'rihla-library-http-')),accounts={},directory=new Map();let sessions,index,ledger,closed=false;
 function cleanup(){if(closed)return;closed=true;ledger?.close();index?.close();sessions?.close();rmSync(root,{recursive:true,force:true})}
 try{
  sessions=openSessions(join(root,'sessions.sqlite'),{clock});
  for(const [name,roles] of Object.entries({editor:['library_editor'],otherEditor:['library_editor'],approver:['library_approver'],auditor:['library_audit'],evidenceEditor:['evidence_editor'],evidenceApprover:['evidence_approver'],imageEditor:['image_editor'],imageApprover:['image_approver'],support:['support'],traveler:['traveler'],dual:['library_editor','library_approver']})){
   const id=randomUUID();sessions.provision(id);directory.set(id,{id,roles});accounts[name]={id,...sessions.issue(id)};
  }
  const policy={version:1,policies:[{id:'fixture',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic fixture only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:false}]};
  const imagePolicy={version:1,grants:[{id:'fixture-image',host:'photos.example.org',pathPrefix:'/public',licenseLabel:'Synthetic',permissionBasis:'synthetic fixture only',approvedUntil:'2027-12-31T00:00:00Z',metadataStorage:true,remoteDisplay:true,binaryStorage:false,reuse:false}]};
  index=openPublicIndex(join(root,'public.sqlite'),policy,{clock,imagePolicy});
  ledger=openRecommendationLedger(join(root,'ledger.sqlite'),{version:1,engineVersions:['fixture'],grants:[{id:'fixture-grant',mode:'identity',indexPolicyId:'fixture',permissionBasis:'synthetic fixture only',approvedUntil:'2027-12-31T00:00:00Z',retentionDays:7,allowDraftHandoff:true}]},policy,{clock});
  const batch=key=>({version:1,venues:[{policyId:'fixture',sourceKey:key,destination:'City',name:'Synthetic '+key,aliases:[],city:'City',country:'ES',sourceUrl:'https://example.org/culture/'+key,checkedAt:new Date(clock()).toISOString()}],sessions:[]});
  const itemId=index.importBatch(batch('museum')).venues[0];
  ledger.recordDelivered({eventId:randomUUID(),grantId:'fixture-grant',surface:'discovery',engineVersion:'fixture',observation:batch('park')});
  const review=createRecommendationReview({ledger,index});
  const resolvePrincipal=req=>{
   const auth=req.headers.authorization;
   if(typeof auth!=='string'||!/^Bearer [a-f0-9]{64}$/.test(auth)||req.headersDistinct.authorization?.length!==1)return null;
   const s=sessions.resolve(auth.slice(7)),p=directory.get(s?.id);
   return p?{id:p.id,roles:[...p.roles]}:null;
  };
  const handle=createLibraryHandler({index,ledger,review,resolvePrincipal,bodyTimeoutMs,maxActiveBodies});
  const assets=new Map([
   ['/library-admin/',['library.html','text/html; charset=utf-8']],
   ['/library-admin/library.css',['library.css','text/css; charset=utf-8']],
   ['/library-admin/library.mjs',['library.mjs','text/javascript; charset=utf-8']],
   ['/library-admin/library-forms.mjs',['library-forms.mjs','text/javascript; charset=utf-8']]
  ].map(([url,[file,type]])=>[url,{type,body:readFileSync(new URL('../admin/'+file,import.meta.url))}]));
  const server=http.createServer((req,res)=>{
   if(closed||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)){res.writeHead(403);return res.end()}
   const asset=assets.get(req.url);
   if(req.method==='GET'&&asset){
    res.writeHead(200,{'Content-Type':asset.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});
    return res.end(asset.body);
   }
   return handle(req,res);
  });
  server.once('close',cleanup);
  return {server,accounts,itemId,batch,cleanup,disable(name){sessions.disable(accounts[name].id)},removeRole(name){directory.get(accounts[name].id).roles=[]}};
 }catch(e){cleanup();throw e}
}
