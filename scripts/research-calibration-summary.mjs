// #603: node scripts/research-calibration-summary.mjs CAL04=/private/dir [CAL05=...]
// Local, read-only inventory of the operator's recorded measurements. No
// credentials, receipt, database, generated text, URLs or request IDs in output.
// Matching files do not authenticate a provider response or prove a web step.
import {closeSync,constants,fstatSync,lstatSync,openSync,readFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';

const runs=new Map([
 ['CAL04','MAD-SEV-CAL-04-20270122'],['CAL05','CPT-CAL-05-20270215'],
 ['CAL06','PAR-CAL-06-20270202'],['CAL07','TYO-CAL-07-20270318'],['CAL08','IST-CAL-08-20270205']
]);
const outcomes=new Set(['rihla_timeout','headers_timeout','transport_error','response_read_error',
 'provider_http_error','response_received','not_observed']);
const results=new Set(['conditional_draft','review_needed','needs_input','unreadable']);
const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
const money=n=>Number.isFinite(n)&&n>=0?n:null;
const length=rows=>Array.isArray(rows)?rows.length:null;
function check(value){
 if(!value)throw new Error('INVALID_RECORD');
}
function read(path){
 const before=lstatSync(path,{throwIfNoEntry:false});
 if(!before)return null;
 check(before.isFile()&&before.nlink===1);
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const info=fstatSync(fd);
  check(info.isFile()&&info.nlink===1&&info.dev===before.dev&&info.ino===before.ino);
  return new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(fd));
 }finally{closeSync(fd)}
}
function pair(directory,run){
 const info=lstatSync(directory);
 check(info.isDirectory()&&info.uid===process.getuid()&&(info.mode&0o077)===0);
 const names=[run+'.claim.json',run+'.json'].map(name=>join(directory,name));
 const texts=names.map(path=>read(path));
 check(isDeepStrictEqual(texts,names.map(path=>read(path))));
 return texts;
}
function validateClaim(claim,run,code){
 check(claim.runId===run&&claim.caseId===run.slice(0,-9)&&claim.status==='started'&&claim.providerExecution==='unknown');
 check(claim.model==='gpt-6.2-sol'&&typeof claim.approvalRef==='string'&&claim.approvalRef.length>0);
 check(typeof claim.requestFingerprint==='string'&&/^[a-f0-9]{64}$/.test(claim.requestFingerprint));
 check(claim.identity?.task&&claim.settings?.reasoning?.effort);
 check(claim.transport==='configured_provider'||claim.transport==='injected_test');
 if(claim.transport==='configured_provider'){
  const prefix=code+'_Sentinel_';
  check(claim.approvalRef.startsWith(prefix)&&/^[a-f0-9]{32}$/.test(claim.approvalRef.slice(prefix.length)));
 }
}
function validateReport(claim,report){
 const keys=['runId','caseId','transport','model','approvalRef','requestFingerprint','identity','settings'];
 check(keys.every(key=>isDeepStrictEqual(claim[key],report[key])));
 if(report.status==='failed_or_unknown'){
  check(report.providerExecution==='unknown');
  return;
 }
 check(report.status==='reported'&&report.providerExecution==='response_returned'&&results.has(report.result));
 check(report.requestedModel===claim.model&&isDeepStrictEqual(report.expectedIdentity,claim.identity));
 check(report.bookingExecuted===false&&report.networkExecutedByReport===false);
}
function counters(report){
 const {usage,diagnostics,providerReportedSourceRefs:refs,metrics}=report;
 const input=count(usage?.inputTokens),output=count(usage?.outputTokens);
 const searches=count(diagnostics?.searchCalls),completed=count(diagnostics?.completedSearchCalls);
 check(completed===null||searches===null||completed<=searches);
 check(searches===null||count(usage?.searchCalls)===null||usage?.searchCalls===searches);
 const rated=report.costBasis==='estimated_from_reported_usage_not_invoice'&&
  input!==null&&output!==null&&searches!==null&&count(usage?.cachedTokens)!==null&&usage?.cachedTokens<=input;
 return {inputTokens:input,outputTokens:output,searchCalls:searches,completedSearchCalls:completed,
  estimatedUsd:rated&&report.transport==='configured_provider'?money(usage?.estimatedUsd):null,consulted:length(refs?.consulted),cited:length(refs?.cited),
  plannedDays:length(metrics?.plannedDates),visits:count(metrics?.scheduledVisits),lodgingNights:count(metrics?.lodgingNights),
  mainSegments:count(metrics?.mainTransportSegments),issues:length(report.projected?.issues),pending:length(report.projected?.pending)};
}
function inspect(directory,run,code){
 const [rawClaim,rawReport]=pair(directory,run);
 if(rawClaim===null)return {state:rawReport===null?'no_files':'orphan_report'};
 const claim=JSON.parse(rawClaim);
 validateClaim(claim,run,code);
 const transport=claim.transport;
 if(rawReport===null)return {state:'claim_only',transport};
 const report=JSON.parse(rawReport);
 validateReport(claim,report);
 const diagnostic=report.transportDiagnostic?.outcome;
 const recorded={transport,runnerElapsedMs:count(report.elapsedMs),
  outcome:outcomes.has(diagnostic)?diagnostic:null};
 if(report.status==='failed_or_unknown')return {...recorded,state:'failed_or_unknown'};
 return {...recorded,state:report.result,...counters(report)};
}
function row(code,run,directory){
 if(directory===undefined)return {code,state:'not_supplied'};
 try{return {code,...inspect(directory,run,code)}}
 catch{return {code,state:'invalid_or_changed'}}
}
export function summarizeCalibrations(args){
 const paths=new Map();
 for(const arg of args){
  const split=arg.indexOf('='),code=arg.slice(0,split),dir=arg.slice(split+1);
  check(split>0&&runs.has(code)&&!paths.has(code)&&isAbsolute(dir));
  paths.set(code,dir);
 }
 check(paths.size>0);
 const cases=[...runs].map(([code,run])=>row(code,run,paths.get(code)));
 const measured=cases.filter(item=>item.transport==='configured_provider'&&money(item.estimatedUsd)!==null);
 // A partial total would hide unknown costs. A simulation never contributes.
 const estimatedTotalUsd=measured.length===runs.size?measured.reduce((sum,item)=>sum+item.estimatedUsd,0):null;
 return {mode:'recorded_only',providerExecutionVerified:false,webStepsVerified:false,
  providerCallsBySummary:0,billedUsd:null,estimatedTotalUsd:money(estimatedTotalUsd),cases};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{console.log(JSON.stringify(summarizeCalibrations(process.argv.slice(2)),null,2))}
 catch{console.error('CALIBRATION_SUMMARY_INPUT_INVALID');process.exitCode=1}
}
