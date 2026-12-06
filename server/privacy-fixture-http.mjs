// Test-only listener adapter. Not a route of the shared-token traveler API.
import {fixturePrivacySummary} from './privacy-summary.mjs';
import {readOwnerJson,sendOwnerJson as send} from './owner-http-json.mjs';
const readRequest=req=>readOwnerJson(req,{tooLarge:'PRIVACY_REQUEST_TOO_LARGE',invalid:'PRIVACY_REQUEST_INVALID'});
export const privacyCancelId=path=>/^\/me\/privacy\/requests\/([a-f0-9-]{36})\/cancel$/.exec(path)?.[1]??null;
export const privacyExportId=path=>/^\/me\/privacy\/requests\/([a-f0-9-]{36})\/export$/.exec(path)?.[1]??null;
export async function handleFixturePrivacy(req,res,scope,rawStore){
 try{
  const store=scope.guardStore(rawStore);
  let status=200;
  const path=new URL(req.url,'http://localhost').pathname;
  const exportId=privacyExportId(path);
  if(req.method==='GET'&&exportId){
   const data=store.readPrivacyExport(exportId);
   scope.assertLive();
   return send(res,200,data);
  }
  if(req.method==='POST'){
   const input=await readRequest(req);
   const id=privacyCancelId(path);
   if(id){store.cancelPrivacyRequest(id,input)}
   else{
    if(input?.kind==='export'){store.generatePrivacyExport(input)}
    else{store.receivePrivacyRequest(input)}
    status=202;
   }
  }
  const data=fixturePrivacySummary(store.listPrivacyRequests());
  scope.assertLive();
  send(res,status,data);
 }catch(e){
  if(!scope.authorized()){return send(res,401,{error:'SESSION_NOT_LIVE'})}
  const allowed=[400,404,409,410,413];
  if(allowed.includes(e?.status)){return send(res,e.status,{error:e.code})}
  return send(res,503,{error:'PRIVACY_UNAVAILABLE'});
 }
}
