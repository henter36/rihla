#!/usr/bin/env node
// Local owner launcher. Never installs dependencies, creates an approval,
// submits a traveler request, or passes provider credentials to Expo/Chrome.
import {spawnSync} from 'node:child_process';
import {existsSync,lstatSync,mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {liveGeneralOperatorConfiguration} from '../server/reference-general-operator-approval.mjs';
import {generalOperatorGrant,generalOperatorRates} from '../server/reference-general-operator-budget.mjs';
import {fail,uuid} from '../server/reference-general-rehearsal-record.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),mobile=join(root,'mobile'),core=join(root,'core');
const compiler=join(core,'node_modules/typescript/bin/tsc'),expo=join(mobile,'node_modules/expo/bin/cli');
const browserModule=join(mobile,'scripts/general-browser.mjs');
const usage='node --env-file-if-exists=.env scripts/research-general-operator-web.mjs --live /absolute/private-store [requestId]\n'+
 'node scripts/research-general-operator-web.mjs --recover /absolute/private-store requestId\nSee docs/GENERAL_OPERATOR_LIVE_ar.md. No approval or dispatch on startup.';
const invalid=()=>fail('GENERAL_OPERATOR_LAUNCH_INVALID');
const label=value=>typeof value==='string'&&value.trim().length>0;
const desktopEnv=['PATH','HOME','TMPDIR','TEMP','TMP','SystemRoot','USERPROFILE','USER','LOGNAME','SHELL','LANG','LC_ALL','LC_CTYPE','DISPLAY','XAUTHORITY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS'];
export function restrictDesktopEnvironment(env){
 // The provider coordinator has already snapshotted the trusted config.
 // Child processes, including Chrome, inherit only desktop necessities.
 for(const key of Object.keys(env))if(!desktopEnv.includes(key))delete env[key];
}
export function generalWebBuildEnvironment(source){
 const env={CI:'true',EXPO_NO_TELEMETRY:'1',EXPO_OFFLINE:'1',EXPO_NO_DOTENV:'1',EXPO_PUBLIC_RIHLA_APP_MODE:'traveler-general'};
 for(const key of ['PATH','HOME','TMPDIR','TEMP','TMP','SystemRoot','USERPROFILE'])if(source[key])env[key]=source[key];
 return env;
}
function build(cwd,args){
 const result=spawnSync(process.execPath,args,{cwd,env:generalWebBuildEnvironment(process.env),stdio:'ignore'});
 if(result.status!==0)throw fail('GENERAL_OPERATOR_WEB_BUILD_FAILED');
}
export function exportGeneralOperatorWeb(directory){
 build(core,[compiler,'-p','tsconfig.json']);
 build(mobile,[expo,'export','--platform','web','--output-dir',directory]);
}
export function generalOperatorLaunchOptions(args,source=process.env){
 const [mode,directory,requestId]=args,env={...source};
 if(args.length<2||args.length>3||!['--live','--recover'].includes(mode)||
  !isAbsolute(directory)||realpathSync(directory)!==directory||!label(env.RIHLA_PLAN_MODEL)||
  !label(env.CHROME_BIN)||!isAbsolute(env.CHROME_BIN)||requestId!==undefined&&!uuid(requestId)||
  mode==='--recover'&&!requestId)throw invalid();
 const info=lstatSync(directory);
 if(!info.isDirectory()||(info.mode&0o077)!==0||typeof process.getuid==='function'&&info.uid!==process.getuid())throw invalid();
 const reopen=existsSync(join(directory,'general-operator.sqlite')),model=env.RIHLA_PLAN_MODEL;
 let owner=env.RIHLA_GENERAL_OWNER_ID;
 if(mode==='--live'){
  const path=join(directory,'general-operator-usage.sqlite');
  if(env.RIHLA_USAGE_DB!==undefined&&env.RIHLA_USAGE_DB!==path)throw invalid();
  env.RIHLA_USAGE_DB=path;
  const rates=generalOperatorRates(env,model);
  const grant=generalOperatorGrant(liveGeneralOperatorConfiguration(directory,env,model),{testOnly:false,model,rates,directory});
  if(grant.approvedAt>Date.now()||grant.expiresAt<=Date.now()||owner!==undefined&&owner!==grant.ownerId)throw invalid();
  owner=grant.ownerId;
 }
 if(!label(owner)||(!reopen&&(mode==='--recover'||requestId!==undefined)))throw invalid();
 const recoveryOnly=mode==='--recover';
 return {directory,owner,requestId,executablePath:env.CHROME_BIN,recoveryOnly,options:{liveEnabled:true,reopen,recoveryOnly,model,env}};
}
// Injectable only by trusted Node tests. The CLI uses the real Astra launcher;
// no fixture data, alternate browser route or transport can be selected by CLI.
export async function launchOwnerGeneralWeb(access,{owner,requestId,executablePath,recoveryOnly=false,testOnly=false},{exportSite=exportGeneralOperatorWeb,launch,report=console.log}){
 let directory;
 try{
  directory=mkdtempSync(join(tmpdir(),'rihla-owner-web-'));
  await exportSite(directory);
  const api=access.forOwner(owner);
  const state=requestId===undefined?api.createSession():api.recover(requestId);
  if(state.mode!=='operator'||!uuid(state.requestId))throw invalid();
  report('RIHLA requestId (private recovery): '+state.requestId);
  await launch(directory,{access,owner,requestId:state.requestId,executablePath,recoveryOnly,testOnly});
 }finally{
  try{await access.close()}finally{if(directory)rmSync(directory,{recursive:true,force:true})}
 }
}
function prerequisites(executablePath){
 if(!existsSync(browserModule))throw fail('GENERAL_OPERATOR_WEB_INTEGRATION_REQUIRED');
 for(const path of [compiler,expo,executablePath,join(mobile,'node_modules/playwright-core/package.json'),join(mobile,'node_modules/react-dom/package.json'),join(mobile,'node_modules/react-native-web/package.json')]){
  if(!existsSync(path))throw fail('GENERAL_OPERATOR_WEB_PREREQUISITES_REQUIRED');
 }
}
async function main(args){
 if(args.length===1&&args[0]==='--help'){console.log(usage);return}
 const setup=generalOperatorLaunchOptions(args);
 prerequisites(setup.executablePath);
 const {launchGeneralOperator}=await import(pathToFileURL(browserModule).href);
 if(typeof launchGeneralOperator!=='function')throw fail('GENERAL_OPERATOR_WEB_INTEGRATION_REQUIRED');
 const access=openGeneralOperatorAccess(setup.directory,setup.options);
 restrictDesktopEnvironment(process.env);
 await launchOwnerGeneralWeb(access,setup,{launch:launchGeneralOperator});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await main(process.argv.slice(2))}catch(error){
  console.error(typeof error?.code==='string'&&/^GENERAL_OPERATOR_[A-Z_]+$/.test(error.code)?error.code:'GENERAL_OPERATOR_LAUNCH_FAILED');
  process.exitCode=1;
 }
}
