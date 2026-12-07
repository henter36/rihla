// Loopback-only administrative listener. Real handlers retain their own authorization.
import http from 'node:http';
import {readFileSync} from 'node:fs';
const CSP="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const security={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':CSP};
const assetPaths={
 '/console/':'console.html','/console/console.css':'console.css','/console/console.mjs':'console.mjs','/console/console-model.mjs':'console-model.mjs',
 '/library-admin/':'library.html','/library-admin/library.css':'library.css','/library-admin/library.mjs':'library.mjs','/library-admin/library-forms.mjs':'library-forms.mjs',
 '/admin/':'support.html','/admin/support.css':'support.css','/admin/support.mjs':'support.mjs'
};
function loadAssets(){
 return new Map(Object.entries(assetPaths).map(([path,file])=>[path,{body:readFileSync(new URL('../admin/'+file,import.meta.url)),type:(file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript')+'; charset=utf-8'}]));
}
function reject(res,status,error){
 if(res.writableEnded||res.destroyed)return;
 if(res.headersSent){res.destroy();return}
 res.writeHead(status,{...security,'Content-Type':'application/json; charset=utf-8',Connection:'close'});
 res.end(JSON.stringify({error}));
}
function localRequest(req){
 return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)&&/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(req.headers.host??'');
}
export function createAdminListener({libraryHandler,supportHandler,metricsHandler,generationHandler,assets=loadAssets()}={}){
 if(typeof libraryHandler!=='function'||typeof supportHandler!=='function')throw Error('ADMIN_HANDLER_CONFIG_INVALID');
 return http.createServer({requestTimeout:30000,headersTimeout:10000},async(req,res)=>{
  try{
   if(!localRequest(req))return reject(res,403,'FORBIDDEN');
   const path=req.url??'';
   const asset=assets.get(path);
   if(req.method==='GET'&&asset){res.writeHead(200,{...security,'Content-Type':asset.type});return res.end(asset.body)}
   if(['cross-site','same-site'].includes(req.headers['sec-fetch-site'])){
    return reject(res,403,'FORBIDDEN');
   }
   if((path==='/admin/metrics'||path.startsWith('/admin/metrics?'))&&typeof metricsHandler==='function'){
    return await metricsHandler(req,res);
   }
   if(typeof generationHandler==='function'&&(path==='/admin/generation-quality'||path.startsWith('/admin/generation-quality?')||/^\/admin\/itineraries\/[^/]+\/audit$/.test(path))){
    return await generationHandler(req,res);
   }
   if(!path.startsWith('/library/')&&!path.startsWith('/support/')){
    return reject(res,404,'NOT_FOUND');
   }
   // No proxy headers, no token substitution, no merging or expanding roles.
   const handler=path.startsWith('/library/')?libraryHandler:supportHandler;
   await handler(req,res);
  }catch{return reject(res,503,'ADMIN_UNAVAILABLE')}
 });
}
