#!/usr/bin/env node
// Local owner launcher. Never installs dependencies, creates an approval,
// submits a traveler request, or passes provider credentials to Expo/Chrome.
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync,lstatSync,mkdtempSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {openPublicIndex} from '../server/public-index.mjs';
import {liveGeneralOperatorConfiguration} from '../server/reference-general-operator-approval.mjs';
import {generalOperatorGrant,generalOperatorRates,requireGeneralOperatorTaskGrant} from '../server/reference-general-operator-budget.mjs';
import {fail,jsonHash,uuid} from '../server/reference-general-rehearsal-record.mjs';
import {attachDateConversionTestHost} from './research-general-date-conversion-test-host.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),mobile=join(root,'mobile'),core=join(root,'core');
const compiler=join(core,'node_modules/typescript/bin/tsc'),expo=join(mobile,'node_modules/expo/bin/cli');
const browserModule=join(mobile,'scripts/general-browser.mjs');
const usage='node scripts/research-general-operator-web.mjs --test /absolute/private-test-store [requestId]\n'+
 'node scripts/research-general-operator-web.mjs --test-answer /absolute/private-test-store [requestId]\n'+
 'node --env-file-if-exists=.env scripts/research-general-operator-web.mjs --live /absolute/private-store [requestId]\n'+
 'node --env-file-if-exists=.env scripts/research-general-operator-web.mjs --live-answer /absolute/existing-private-store [requestId]\n'+
 'node scripts/research-general-operator-web.mjs --recover /absolute/private-store requestId\n'+
 'Optional --test-answer library: existing public-index-test.sqlite and public-index-test-policy.json in the private test store; public-index-test-images.json optional. Synthetic example domains only.\n'+
 'See docs/GENERAL_OPERATOR_LIVE_ar.md. No approval or dispatch on startup.';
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
function checkDirectory(directory){
 if(!isAbsolute(directory)||realpathSync(directory)!==directory)throw invalid();
 const info=lstatSync(directory);
 if(!info.isDirectory()||(info.mode&0o077)!==0||typeof process.getuid==='function'&&info.uid!==process.getuid())throw invalid();
}
function syntheticLaunch(directory,requestId,executablePath,owner='general-test-owner',travelerAnswer=false){
 if(!label(owner)||existsSync(join(directory,'general-operator.sqlite'))||existsSync(join(directory,'general-operator-approval.json')))throw invalid();
 const reopen=existsSync(join(directory,'general-operator-test.sqlite'));
 if(requestId!==undefined&&!reopen)throw invalid();
 const model='synthetic-only',rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
 const now=Date.now(),grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:directory,ownerId:owner,decisionRef:'synthetic-launch-only',
  model,approvedAt:now,expiresAt:now+86400000,maxRequests:20,perRequestMicros:10000000,totalMicros:200000000,inputTokenAllowance:500000,
  timeoutMs:900000,requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 return {directory,owner,requestId,executablePath,testOnly:true,recoveryOnly:false,
  options:{testOnly:true,reopen,model,grant,travelerAnswer,env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})}}};
}
function liveLaunch(directory,owner,env,model,travelerAnswer){
 const path=join(directory,'general-operator-usage.sqlite');
 if(env.RIHLA_USAGE_DB!==undefined&&env.RIHLA_USAGE_DB!==path)throw invalid();
 env.RIHLA_USAGE_DB=path;
 const rates=generalOperatorRates(env,model);
 const grant=generalOperatorGrant(liveGeneralOperatorConfiguration(directory,env,model),{testOnly:false,model,rates,directory});
 requireGeneralOperatorTaskGrant(grant,{testOnly:false,travelerAnswer});
 if(grant.approvedAt>Date.now()||grant.expiresAt<=Date.now()||owner!==undefined&&owner!==grant.ownerId)throw invalid();
 return grant.ownerId;
}
export function generalOperatorLaunchOptions(args,source=process.env){
 const [mode,directory,requestId]=args;
 if(args.length<2||args.length>3||!['--test','--test-answer','--live','--live-answer','--recover'].includes(mode)||
  !label(directory)||!label(source.CHROME_BIN)||!isAbsolute(source.CHROME_BIN)||
  requestId!==undefined&&!uuid(requestId)||mode==='--recover'&&!requestId)throw invalid();
 checkDirectory(directory);
 const travelerAnswer=mode==='--test-answer'||mode==='--live-answer';
 if(mode==='--test'||mode==='--test-answer')return syntheticLaunch(directory,requestId,source.CHROME_BIN,source.RIHLA_GENERAL_OWNER_ID,travelerAnswer);
 const env={...source},model=env.RIHLA_PLAN_MODEL,reopen=existsSync(join(directory,'general-operator.sqlite'));
 if(!label(model))throw invalid();
 if(travelerAnswer&&!reopen)throw invalid();
 const owner=mode==='--live'||mode==='--live-answer'?liveLaunch(directory,env.RIHLA_GENERAL_OWNER_ID,env,model,travelerAnswer):env.RIHLA_GENERAL_OWNER_ID;
 if(!label(owner)||(!reopen&&(mode==='--recover'||requestId!==undefined)))throw invalid();
 const recoveryOnly=mode==='--recover';
 return {directory,owner,requestId,executablePath:env.CHROME_BIN,recoveryOnly,options:{liveEnabled:true,reopen,recoveryOnly,model,env,travelerAnswer}};
}
function testLibraryFile(directory,name){
 const path=join(directory,name),info=lstatSync(path);
 if(!info.isFile()||info.nlink!==1||realpathSync(path)!==path)throw invalid();
 return path;
}
const exampleHost=value=>typeof value==='string'&&/(?:^|\.)example\.(?:org|com|net)$/.test(value);
// Only the operator's separate, already-created synthetic catalog. Do not
// use the production index configuration, create a catalog or import rows.
export function openOwnerTestLibrary(setup){
 if(setup.testOnly!==true||setup.options?.testOnly!==true||setup.options.travelerAnswer!==true||setup.recoveryOnly)return undefined;
 try{
  checkDirectory(setup.directory);
  const db=testLibraryFile(setup.directory,'public-index-test.sqlite');
  const policy=JSON.parse(readFileSync(testLibraryFile(setup.directory,'public-index-test-policy.json'),'utf8'));
  const imageFile=join(setup.directory,'public-index-test-images.json');
  const imagePolicy=existsSync(imageFile)?JSON.parse(readFileSync(testLibraryFile(setup.directory,'public-index-test-images.json'),'utf8')):undefined;
  if(!Array.isArray(policy.policies)||!policy.policies.every(p=>exampleHost(p.host))||
   imagePolicy!==undefined&&(!Array.isArray(imagePolicy.grants)||!imagePolicy.grants.every(g=>exampleHost(g.host))))return undefined;
  return openPublicIndex(db,policy,{imagePolicy});
 }catch{return undefined}
}
// Injectable only by trusted Node tests. Every CLI mode uses the real Astra
// launcher; --test has only the isolated trusted synthetic transport.
export async function launchOwnerGeneralWeb(access,{owner,requestId,executablePath,recoveryOnly=false,testOnly=false,libraryIndex,travelerAnswer},
 {exportSite=exportGeneralOperatorWeb,launch,report=console.log,prepareDesktop=()=>{}}){
 let directory;
 try{
  prepareDesktop();
  directory=mkdtempSync(join(tmpdir(),'rihla-owner-web-'));
  await exportSite(directory);
  const api=access.forOwner(owner);
  const state=requestId===undefined?api.createSession():api.recover(requestId);
  if(state.mode!=='operator'||!uuid(state.requestId))throw invalid();
  report('RIHLA requestId (private recovery): '+state.requestId);
  await launch(directory,{access,owner,requestId:state.requestId,executablePath,recoveryOnly,testOnly,...(travelerAnswer===undefined?{}:{travelerAnswer}),...(libraryIndex?{libraryIndex}:{})});
 }finally{
  try{await access.close()}finally{if(directory)rmSync(directory,{recursive:true,force:true})}
 }
}
export async function launchConfiguredOwnerGeneralWeb(setup,dependencies){
 const libraryIndex=openOwnerTestLibrary(setup);
 try{
  const options=libraryIndex?{...setup.options,libraryIndex}:setup.options;
  const access=openGeneralOperatorAccess(setup.directory,options);
  let host=access;
  try{
   if(setup.testOnly===true&&options.travelerAnswer===true&&!setup.recoveryOnly)host=attachDateConversionTestHost(access,setup);
  }catch(error){access.close();throw error}
  await launchOwnerGeneralWeb(host,{...setup,libraryIndex,travelerAnswer:options.travelerAnswer===true},dependencies);
 }finally{libraryIndex?.close()}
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
 if(setup.testOnly&&setup.options.travelerAnswer){
  const {syntheticTravelerAnswerTransport}=await import('./research-general-traveler-answer-fixture.mjs');
  setup.options.testTransport=syntheticTravelerAnswerTransport;
 }else if(setup.testOnly){
  const {testOperatorResponse}=await import('../mobile/scripts/general-synthetic-program.mjs');
  if(typeof testOperatorResponse!=='function')throw fail('GENERAL_OPERATOR_WEB_INTEGRATION_REQUIRED');
  setup.options.testTransport=async body=>testOperatorResponse(body);
 }
 await launchConfiguredOwnerGeneralWeb(setup,{launch:launchGeneralOperator,prepareDesktop:()=>restrictDesktopEnvironment(process.env)});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await main(process.argv.slice(2))}catch(error){
  console.error(typeof error?.code==='string'&&/^GENERAL_OPERATOR_[A-Z_]+$/.test(error.code)?error.code:'GENERAL_OPERATOR_LAUNCH_FAILED');
  process.exitCode=1;
 }
}
