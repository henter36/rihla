// Separate loopback-only review host. No native fetch, production account,
// live flag, booking, arbitrary scenario, or registration in the main server.
import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import {readFileSync} from 'node:fs';
import {createUnifiedFixtureDatabase} from './unified-device-fixture.mjs';
import {createUnifiedPilotReviewHttp} from './unified-fixture-http.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function createFlexiblePilotWebReviewServer({env,rateCard,approval,fetcher,ledger,clock=Date.now}={}){
 if(typeof fetcher!=='function'||fetcher===globalThis.fetch||!ledger){throw fail('PILOT_REVIEW_TRANSPORT_REQUIRED')}
 const {request}=JSON.parse(readFileSync(new URL('./fixtures/unified-v28-device.json',import.meta.url),'utf8'));
 const token='rihla-fixture-'+randomBytes(24).toString('hex'),secret=Buffer.from('Bearer '+token);
 const db=createUnifiedFixtureDatabase(),requests=new AsyncLocalStorage();
 let live=true;
 const scope={authorized:()=>live&&requests.getStore()===true,assertLive(){if(!scope.authorized())throw fail('SESSION_NOT_LIVE')}};
 const readAuthorizedContext=id=>uuid.test(id)?{request:{...structuredClone(request),requestId:id},
  selectedPlaces:[],protectedBookings:[],fixedAppointments:[]}:null;
 function authorized(req){
  const value=req.headers.authorization,received=typeof value==='string'?Buffer.from(value):Buffer.alloc(0);
  return req.socket.localAddress==='127.0.0.1'&&req.headersDistinct.authorization?.length===1&&
   received.length===secret.length&&timingSafeEqual(received,secret);
 }
 const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
 try{
  const handle=createUnifiedPilotReviewHttp({db,ownerId:'unified-pilot-review',scope,clock,readAuthorizedContext,env,rateCard,approval,fetcher,ledger});
  const server=createServer((req,res)=>{
   if(req.method==='GET'&&req.url==='/health'){
    return json(res,200,{status:'ok',mode:'unified-pilot-review',fixture:true,openaiConfigured:false,
     mapsConfigured:false,providerResponses:'injected_test',database:'memory',bookingChanges:false,generationStrategy:'unified_fixture'});
   }
   return requests.run(authorized(req),()=>{
    if(req.method==='GET'&&['/trips','/me/trips'].includes(req.url)){
     if(!scope.authorized()){return json(res,401,{error:'SESSION_NOT_LIVE'})}
     return json(res,200,req.url==='/trips'?[]:{trips:[]});
    }
    return handle(req,res);
   });
  });
  server.headersTimeout=15000;
  server.on('close',()=>{live=false;db.close()});
  return {server,token,listen:()=>new Promise((resolve,reject)=>{
   server.once('error',reject);server.listen(0,'127.0.0.1',()=>{server.off('error',reject);resolve('http://127.0.0.1:'+server.address().port)});
  })};
 }catch(error){db.close();throw error}
}
