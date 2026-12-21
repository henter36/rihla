// Operator machine only. See SOL02_REVIEW_ar.md. No network install or pilot dispatch.
import {lstatSync,mkdtempSync,rmSync,statSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {SECOND_RUN} from '../../server/reference-whole-pilot-selection.mjs';

const mobile=fileURLToPath(new URL('../',import.meta.url));
const core=join(mobile,'..','core');
const compiler=join(core,'node_modules/typescript/bin/tsc');
const expo=join(mobile,'node_modules/expo/bin/cli');
const pins=['RIHLA_REVIEW_CLAIM_SHA256','RIHLA_REVIEW_REPORT_SHA256'];
function regular(path){
 try{return lstatSync(path).isFile()}catch{return false}
}
function directoryReady(path){
 if(!path||!isAbsolute(path))return false;
 try{
  const info=statSync(path);
  return info.isDirectory()&&(info.mode&0o022)===0;
 }catch{return false}
}
// Metadata only. The authorized host verifies the actual bytes on manual GET.
export function missingInputs(env){
 const missing=pins.filter(name=>!/^[a-f0-9]{64}$/.test(env[name]??''));
 const dir=env.RIHLA_REFERENCE_PILOT_DIR;
 if(!directoryReady(dir))missing.push('RIHLA_REFERENCE_PILOT_DIR');
 else for(const suffix of ['.claim.json','.json']){
  const name=SECOND_RUN+suffix;
  if(!regular(join(dir,name)))missing.push(name);
 }
 return missing;
}
function prerequisites(){
 const missing=missingInputs(process.env);
 if(!regular(compiler))missing.push('core/typescript');
 if(!regular(expo))missing.push('mobile/expo');
 for(const name of ['react-dom','react-native-web']){
  if(!regular(join(mobile,'node_modules',name,'package.json')))missing.push('mobile/'+name);
 }
 return missing;
}
export function buildEnvironment(source){
 const env={CI:'true',EXPO_NO_TELEMETRY:'1',EXPO_OFFLINE:'1',EXPO_NO_DOTENV:'1',
  EXPO_PUBLIC_RIHLA_APP_MODE:'operator-review'};
 for(const key of ['PATH','HOME','TMPDIR','TEMP','TMP','SystemRoot','USERPROFILE']){
  if(source[key])env[key]=source[key];
 }
 return env;
}
function build(cwd,args){
 const child=spawnSync(process.execPath,args,{cwd,env:buildEnvironment(process.env),stdio:'ignore'});
 if(child.status!==0)throw new Error('BUILD_FAILED');
}
export function exportReview(dir){
 build(mobile,[expo,'export','--platform','web','--output-dir',dir]);
}
export async function launchReview(host,exportSite=exportReview){
 let dir,web,closing;
 async function cleanup(){
  try{await web?.close()}finally{
   try{await host.close()}finally{if(dir)rmSync(dir,{recursive:true,force:true})}
  }
 }
 try{
  dir=mkdtempSync(join(tmpdir(),'rihla-review-'));
  exportSite(dir);
  const {startReviewWeb}=await import('./whole-pilot-review-web.mjs');
  web=await startReviewWeb(dir,await host.listen());
  return {origin:web.origin,close:()=>closing??=cleanup()};
 }catch(error){await cleanup();throw error}
}
async function main(args){
 if(args.length>1||(args.length===1&&args[0]!=='--check'))throw new Error('INVALID_ARGUMENT');
 const missing=prerequisites();
 if(missing.length){
  console.error('Missing or invalid prerequisites:',missing.join(', '));
  process.exitCode=1;
  return;
 }
 if(args.length){
  console.log('Prerequisites present. Contents and pins are checked only on manual read.');
  return;
 }
 if(!process.stdout.isTTY)throw new Error('PRIVATE_TERMINAL_REQUIRED');
 build(core,[compiler,'-p','tsconfig.json']);
 const {createWholePilotReviewServer}=await import('../../server/reference-whole-pilot-review-http.mjs');
 const host=createWholePilotReviewServer({
  env:{RIHLA_WHOLE_PILOT_RUN:SECOND_RUN,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
   RIHLA_REFERENCE_PILOT_DIR:process.env.RIHLA_REFERENCE_PILOT_DIR},
  claimSha256:process.env.RIHLA_REVIEW_CLAIM_SHA256,
  reportSha256:process.env.RIHLA_REVIEW_REPORT_SHA256,expectedTransport:'configured_provider'
 });
 const session=await launchReview(host);
 const stop=()=>session.close().catch(()=>{process.exitCode=1});
 process.once('SIGINT',stop);
 process.once('SIGTERM',stop);
 console.log('Open Sol-02 review locally:',session.origin);
 console.log('Private session token (paste in the local page only):',host.token);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await main(process.argv.slice(2))}catch{
  console.error('Could not launch Sol-02 review. Use a private terminal and check the local build.');
  process.exitCode=1;
 }
}
