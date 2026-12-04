// #19: synthetic multi-account integration harness; NOT production auth.
// Separate SQLite files and in-memory workflows. No real data or provider keys.
import http from 'node:http';
import {randomBytes,randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from './store.mjs';
import {createServer} from './index.mjs';

const digest=token=>createHash('sha256').update(token).digest();
function reject(res,status){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify({error:status===401?'UNAUTHORIZED':'NOT_FOUND'}));
}
export function createAccountFixture({planningClock=Date.now,generationResearcher}={}){
 const root=mkdtempSync(join(tmpdir(),'rihla-account-fixture-')),accounts=[];
 let closed=false;
 function cleanup(){
  if(closed)return;closed=true;
  for(const account of accounts)account.store.close();
  rmSync(root,{recursive:true,force:true});
 }
 try{
  for(let index=0;index<2;index++){
   const id=randomUUID(),token=randomBytes(32).toString('hex'),store=openStore(join(root,id+'.sqlite'));
   try{
    const inner=createServer({store,token,env:Object.freeze({}),planningClock,
      ...(generationResearcher?{generationResearcher}:{}),
      fetcher:async()=>{throw Error('ACCOUNT_FIXTURE_NETWORK_DISABLED')}});
    const listener=inner.listeners('request')[0];
    if(typeof listener!=='function')throw Error('ACCOUNT_FIXTURE_HANDLER_MISSING');
    accounts.push({id,token,hash:digest('Bearer '+token),store,listener});
   }catch(error){store.close();throw error}
  }
  const server=http.createServer((req,res)=>{
   const authorization=req.headers.authorization;
   if(typeof authorization!=='string'||authorization.length!==71||req.headersDistinct.authorization?.length!==1)return reject(res,401);
   const hash=digest(authorization);let account;
   for(const candidate of accounts)if(timingSafeEqual(candidate.hash,hash))account=candidate;
   if(!account||closed)return reject(res,401);
   // Ignore caller-supplied owner identifiers. Route only by verified credential.
   const raw=String(req.url??'');
   if(!raw.startsWith('/')||raw.startsWith('//'))return reject(res,404);
   let path;try{path=new URL(raw,'http://localhost').pathname}catch{return reject(res,404)}
   if(path!==raw.split('?')[0])return reject(res,404);
   if(!/^\/(?:trips|itineraries)(?:\/|$)/.test(path))return reject(res,404);
   return account.listener(req,res);
  });
  server.once('close',cleanup);
  return {server,accounts:accounts.map(({id,token})=>({id,token})),cleanup};
 }catch(error){cleanup();throw error}
}
