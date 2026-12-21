// Local UI acceptance only. After an operator-review Expo web export:
// node mobile/scripts/whole-pilot-review-web.mjs ABSOLUTE_EXPORT_DIRECTORY LOCAL_REVIEW_URL
// LOCAL_REVIEW_URL is printed by the approved #801 host, never contains the token.
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {startFlexiblePilotStaticWeb} from '../../server/flexible-pilot-web-static.mjs';
import {PATH,localOrigin} from '../ui/whole-pilot-review-client.cjs';

function reviewUrl(url){
 if(typeof url!=='string'||!url.endsWith(PATH)||!localOrigin(url.slice(0,-PATH.length))){
  throw new Error('LOCAL_REVIEW_URL_REQUIRED');
 }
 return url;
}
const DENIED={error:'REVIEW_NOT_AVAILABLE'};
function respond(res,status,body){
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'});
 res.end(JSON.stringify(body));
}
function allowed(req){
 return req.method==='GET'&&req.url===PATH&&req.socket.remoteAddress==='127.0.0.1'&&
  !req.headers['transfer-encoding']&&Number(req.headers['content-length']??0)===0&&
  (!req.headers['sec-fetch-site']||req.headers['sec-fetch-site']==='same-origin')&&
  req.headersDistinct.authorization?.length===1&&/^Bearer rihla-fixture-[a-f0-9]{64}$/.test(req.headers.authorization);
}
export async function startReviewWeb(directory,upstream){
 const target=reviewUrl(upstream);
 const server=createServer(async(req,res)=>{
  if(!allowed(req)){respond(res,404,DENIED);return}
  try{
   const upstreamResponse=await fetch(target,{method:'GET',headers:{Authorization:req.headers.authorization},
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
   const body=await upstreamResponse.json();
   respond(res,upstreamResponse.status,body);
  }catch{respond(res,503,DENIED)}
 });
 const origin=await startFlexiblePilotStaticWeb({server},directory,{port:0});
 return {origin,close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()})};
}
async function main(){
 try{
  const [directory,url,...rest]=process.argv.slice(2);
  if(rest.length)throw new Error('LOCAL_REVIEW_URL_REQUIRED');
  const web=await startReviewWeb(directory,url);
  process.once('SIGINT',()=>web.close());
  process.once('SIGTERM',()=>web.close());
  console.log('Open the local operator-review web build at '+web.origin);
 }catch{console.error('Local operator review web unavailable. Check export and the exact local GET URL.');process.exitCode=1}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
