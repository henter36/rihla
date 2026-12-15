// Operator-only same-origin web export. No API additions, no provider dispatch.
import {lstatSync,readdirSync,readFileSync,realpathSync} from 'node:fs';
import {extname,isAbsolute,join} from 'node:path';

const fail=code=>Object.assign(new Error(code),{code});
const types=Object.freeze({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
 '.css':'text/css; charset=utf-8','.json':'application/json','.png':'image/png','.jpg':'image/jpeg',
 '.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.svg':'image/svg+xml',
 '.ico':'image/x-icon','.ttf':'font/ttf','.otf':'font/otf','.woff':'font/woff','.woff2':'font/woff2'});

function exportFiles(directory){
 if(typeof directory!=='string'||!isAbsolute(directory)){throw fail('PILOT_WEB_EXPORT_REQUIRED')}
 const root=realpathSync(directory),files=new Map();
 const add=(path,route)=>{
  const type=types[extname(path).toLowerCase()];
  if(type&&lstatSync(path).isFile()&&realpathSync(path)===path){files.set(route,{path,type})}
 };
 function walk(dir,route){
  for(const item of readdirSync(dir,{withFileTypes:true})){
   if(item.name.startsWith('.')||item.isSymbolicLink()){continue}
   const path=join(dir,item.name),url=route+'/'+encodeURIComponent(item.name);
   if(item.isDirectory()){walk(path,url)}
   else if(item.isFile()){add(path,url)}
  }
 }
 add(join(root,'index.html'),'/');
 if(!files.has('/')){throw fail('PILOT_WEB_EXPORT_REQUIRED')}
 files.set('/index.html',files.get('/'));
 const icon=join(root,'favicon.ico');
 if(lstatSync(icon,{throwIfNoEntry:false})?.isFile()){add(icon,'/favicon.ico')}
 for(const name of ['_expo','assets']){
  const dir=join(root,name);
  if(lstatSync(dir,{throwIfNoEntry:false})?.isDirectory()){walk(dir,'/'+name)}
 }
 return files;
}
// Canonicalize URL segments, not filesystem paths. The lookup still uses
// only the fixed export map; no path is constructed from request data.
function exportRoute(url){
 const raw=(url??'').split('?')[0];
 try{
  const segments=raw.split('/').map(part=>decodeURIComponent(part));
  if(segments.some(part=>part==='.'||part==='..'||part.includes('/')||part.includes('\\')||part.includes('\0'))){return null}
  return segments.map(part=>encodeURIComponent(part)).join('/');
 }catch{return null}
}
function serveFile(res,file){
 let body;
 try{
  if(realpathSync(file.path)!==file.path||!lstatSync(file.path).isFile()){throw fail('PILOT_WEB_FILE_UNAVAILABLE')}
  body=readFileSync(file.path);
 }catch{res.writeHead(404,{'Cache-Control':'no-store'});res.end();return}
 res.writeHead(200,{'Content-Type':file.type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(body);
}
export async function startFlexiblePilotStaticWeb(host,directory,{port=8788}={}){
 const files=exportFiles(directory),server=host.server;
 const listeners=server.listeners('request');
 if(server.listening||listeners.length!==1){throw fail('PILOT_WEB_HOST_INVALID')}
 const api=listeners[0];
 server.removeListener('request',api);
 server.on('request',(req,res)=>{
  if(req.headers.host!=='127.0.0.1:'+server.address().port){
   res.writeHead(403,{'Cache-Control':'no-store'});res.end();return;
  }
  const file=req.method==='GET'?files.get(exportRoute(req.url)):undefined;
  if(file){return serveFile(res,file)}
  return api(req,res);
 });
 await new Promise((resolve,reject)=>{
  server.once('error',reject);
  server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve()});
 });
 return 'http://127.0.0.1:'+server.address().port;
}
