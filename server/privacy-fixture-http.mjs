// Test-only listener adapter. Not a route of the shared-token traveler API.
import {fixturePrivacySummary} from './privacy-summary.mjs';
const fail=(code,status)=>Object.assign(Error(code),{code,status});
async function readRequest(req){
 const chunks=[];
 let size=0;
 for await(const chunk of req){
  size+=chunk.length;
  if(size>4096){throw fail('PRIVACY_REQUEST_TOO_LARGE',413)}
  chunks.push(chunk);
 }
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
 catch{throw fail('PRIVACY_REQUEST_INVALID',400)}
}
function send(res,status,data){
 if(res.destroyed||res.writableEnded){return}
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(data));
}
export const privacyCancelId=path=>/^\/me\/privacy\/requests\/([a-f0-9-]{36})\/cancel$/.exec(path)?.[1]??null;
export async function handleFixturePrivacy(req,res,scope,rawStore){
 try{
  const store=scope.guardStore(rawStore);
  let status=200;
  if(req.method==='POST'){
   const input=await readRequest(req);
   const id=privacyCancelId(new URL(req.url,'http://localhost').pathname);
   if(id){store.cancelPrivacyRequest(id,input)}
   else{store.receivePrivacyRequest(input);status=202}
  }
  const data=fixturePrivacySummary(store.listPrivacyRequests());
  scope.assertLive();
  send(res,status,data);
 }catch(e){
  if(!scope.authorized()){return send(res,401,{error:'SESSION_NOT_LIVE'})}
  const allowed=[400,404,409,413];
  if(allowed.includes(e?.status)){return send(res,e.status,{error:e.code})}
  return send(res,503,{error:'PRIVACY_UNAVAILABLE'});
 }
}
