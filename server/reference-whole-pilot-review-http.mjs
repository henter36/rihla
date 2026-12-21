// Isolated loopback host for #800. No provider, job, trip or save handler.
import {createServer} from 'node:http';
import {openSessions} from './account-sessions.mjs';
import {WHOLE_PILOT_WEB_OWNER as owner} from './reference-whole-pilot-web-access.mjs';
import {SECOND_ID} from './reference-whole-pilot-selection.mjs';
import {createWholePilotReviewAccess} from './reference-whole-pilot-review-access.mjs';
import {reviewDisplay} from './reference-whole-pilot-review-display.mjs';

const root='/reference-whole-pilot-review/';
const missing=[404,{error:'NOT_FOUND'}];
const invalid=[400,{error:'INVALID_REQUEST'}];
const denied=[401,{error:'SESSION_NOT_LIVE'}];
const unavailable=[503,{error:'FIXTURE_UNAVAILABLE'}];
function route(req){
 if(req.method!=='GET'||!req.url.startsWith(root))return missing;
 const id=req.url.slice(root.length);
 if(req.headers['transfer-encoding']||Number(req.headers['content-length']??0)!==0||
  !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id))return invalid;
 return id===SECOND_ID?null:missing;
}
function read(access){
 try{return [200,reviewDisplay(access.read(SECOND_ID))]}
 catch(error){
  if(error.code==='PILOT_WEB_OPERATOR_REQUIRED')return denied;
  if(/^(?:PILOT_|REFERENCE_WHOLE_|ENOENT$|ENOTDIR$|ELOOP$)/.test(error.code??'')){
   return [409,{error:'REVIEW_NOT_AVAILABLE'}];
  }
  return unavailable;
 }
}
function dispatch(req,token,live,access){
 if(req.socket.remoteAddress!=='127.0.0.1')return missing;
 if(req.headersDistinct.authorization?.length!==1||req.headers.authorization!=='Bearer '+token||!live(owner))return denied;
 const response=route(req)??read(access);
 return live(owner)?response:denied;
}
function reply(res,[status,data]){
 res.writeHead(status,{'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8',
  'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'});
 res.end(JSON.stringify(data));
}
export function createWholePilotReviewServer({env,claimSha256,reportSha256,expectedTransport,clock=Date.now}={}){
 const sessions=openSessions(':memory:',{clock});
 try{
  sessions.provision(owner);
  const session=sessions.issue(owner);
  const token='rihla-fixture-'+session.token;
  const live=id=>id===owner&&sessions.resolve(session.token)?.id===owner;
  const access=createWholePilotReviewAccess({env,claimSha256,reportSha256,expectedTransport,ownerId:owner,authorize:live});
  const server=createServer((req,res)=>{
   let response;
   try{response=dispatch(req,token,live,access)}catch{response=unavailable}
   reply(res,response);
  });
  let closed=false;
  return Object.freeze({token,
   listen(){
    if(closed||server.listening)throw new Error('REVIEW_HOST_NOT_AVAILABLE');
    return new Promise((resolve,reject)=>{
     server.once('error',reject);
     server.listen(0,'127.0.0.1',()=>{
      server.off('error',reject);
      resolve('http://127.0.0.1:'+server.address().port+root+SECOND_ID);
     });
    });
   },
   revoke:()=>sessions.revoke(session.token),
   async close(){
    if(closed)return;
    closed=true;
    if(server.listening)await new Promise(resolve=>server.close(resolve));
    sessions.close();
   }
  });
 }catch(error){sessions.close();throw error}
}
