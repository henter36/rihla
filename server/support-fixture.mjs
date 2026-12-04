// Isolated test fixture, never exposed as production server.
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,randomBytes} from 'node:crypto';
import {createServer} from './index.mjs';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from './owned-store.mjs';
import {openSessions} from './account-sessions.mjs';
import {openSupportCases} from './support-cases.mjs';
import {createSupportHandler} from './support-http.mjs';

export function createSupportFixture({clock=Date.now,route=async()=>({status:'provider_response',source:'Google Maps',durationMinutes:10})}={}){
 const root=mkdtempSync(join(tmpdir(),'rihla-support-http-')),directory=new Map(),accounts={},ownerHandlers=new Map();
 let sessions,cases,closed=false;
 function cleanup(){if(closed)return;closed=true;for(const x of ownerHandlers.values())x.store.close();cases?.close();sessions?.close();rmSync(root,{recursive:true,force:true})}
 try{
  sessions=openSessions(join(root,'sessions.sqlite'),{clock});
  const path=join(root,'owned.sqlite');
  for(const [name,role] of Object.entries({owner:'traveler',otherOwner:'traveler',staff:'support',otherStaff:'support',dispatcher:'support_dispatch',library:'library',auditor:'support_audit'})){
   const id=randomUUID();sessions.provision(id);
   directory.set(id,{id,roles:[role],enabled:true});
   accounts[name]={id,...sessions.issue(id)};
   if(role==='traveler'){
    const store=openOwnedStore(path,{ownerId:id});
    try{const tripId=randomUUID();store.create({id:tripId,revision:1,days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',startPlace:'PRIVATE_HOME',endPlace:'PRIVATE_HOTEL',start:540,end:1080,mode:'walk',activities:[{id:'a1',title:'Museum',place:'PRIVATE_PLACE',start:600,duration:30,fixed:true,bookingKey:JSON.stringify(['fixture','SECRET_BOOKING']),bookingEvidence:'user'},{id:'a2',title:'Flexible walk',place:'PRIVATE_PLACE_2',start:720,duration:30}]}],routes:[]});accounts[name].tripId=tripId}
    finally{store.close()}
   }
  }
  cases=openSupportCases(path,{clock,route,lookupStaff:id=>directory.get(id)});
  const resolvePrincipal=req=>{
   const auth=req.headers.authorization;
   if(typeof auth!=='string'||!/^Bearer [0-9a-f]{64}$/.test(auth)||req.headersDistinct.authorization?.length!==1)return null;
   const session=sessions.resolve(auth.slice(7)),person=directory.get(session?.id);
   return person?.enabled===true?{id:person.id,roles:[...person.roles]}:null;
  };
  const handler=createSupportHandler({cases,resolvePrincipal});
  // Same owned DB and traveler sessions, separate general route-review cache.
  // Only the general proposal endpoints needed for cross-path tests are exposed.
  for(const account of [accounts.owner,accounts.otherOwner]){
   const store=openOwnedStore(path,{ownerId:account.id,clock});
   const token=randomBytes(32).toString('hex');
   try{
    const inner=createServer({store,token,env:Object.freeze({}),planningClock:clock,routeReviewRoute:route,fetcher:async()=>{throw Error('FIXTURE_NETWORK_DISABLED')}});
    ownerHandlers.set(account.id,{store,token,listener:inner.listeners('request')[0]});
   }catch(e){store.close();throw e}
  }
  const assets=new Map([
   ['/admin/', ['support.html','text/html; charset=utf-8']],
   ['/admin/support.css',['support.css','text/css; charset=utf-8']],
   ['/admin/support.mjs',['support.mjs','text/javascript; charset=utf-8']]
  ].map(([url,[file,type]])=>[url,{type,body:readFileSync(new URL('../admin/'+file,import.meta.url))}]));

  const server=http.createServer((req,res)=>{
   if(closed||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)){
    res.writeHead(403,{'Cache-Control':'no-store'});return res.end();
   }
   const asset=assets.get(req.url);
   if(req.method==='GET'&&asset){
    res.writeHead(200,{'Content-Type':asset.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});
    return res.end(asset.body);
   }
   if(/^\/trips\/[a-f0-9-]{36}\/proposals\/[a-f0-9-]{36}\/(?:route-review|route-approve|approve)$/.test(req.url??'')){
    const p=resolvePrincipal(req),entry=ownerHandlers.get(p?.id);
    if(!entry||!p.roles.includes('traveler')){
     res.writeHead(p?404:401,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify({error:'NOT_FOUND'}));
    }
    req.headers.authorization='Bearer '+entry.token;
    return entry.listener(req,res);
   }
   return handler(req,res);
  });
  server.once('close',cleanup);
  return {server,accounts,cleanup,failApprovalAudit(enabled){
   const db=new DatabaseSync(path);
   try{db.exec(enabled?"CREATE TRIGGER IF NOT EXISTS fixture_fail_approval_audit BEFORE INSERT ON support_audit WHEN NEW.action='repair_applied' BEGIN SELECT RAISE(ABORT,'fixture failure'); END":"DROP TRIGGER IF EXISTS fixture_fail_approval_audit")}finally{db.close()}
  },inspectOwner(name,fn){const store=openOwnedStore(path,{ownerId:accounts[name].id});try{return fn(store)}finally{store.close()}},disable(name){const a=accounts[name];directory.get(a.id).enabled=false;sessions.disable(a.id)},removeRole(name){directory.get(accounts[name].id).roles=[]}};
 }catch(e){cleanup();throw e}
}
