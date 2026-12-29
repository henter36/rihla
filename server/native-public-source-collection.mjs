// Optional trusted Node post-answer job. The archived response is not a
// fetch instruction. Only already-consulted, independently permitted public
// pages associated with eligible places are read. No provider call, no
// itinerary transformation, no raw page retention or traveler data output.
import {nativePublicPlaceSourceUrls,ingestTravelerAnswerPublicPlaces} from './model-public-venue-ingest.mjs';
import {publicIndexSourcePolicy} from './public-index.mjs';
import {readPublicVenueObservation} from './public-source-observation-reader.mjs';
import {fetchPublicPage} from './research-source-inspection.mjs';
import {DEFAULT_SOURCE_REQUESTS,MAX_SOURCE_REQUESTS,inspectionDeadlineMs} from './research-source-budget.mjs';

function consultedUrls(raw){
 const calls=raw.output.filter(item=>item?.type==='web_search_call'&&item.status==='completed');
 return new Set(calls.flatMap(call=>Array.isArray(call.action?.sources)?call.action.sources.map(source=>source?.url):[]));
}
function emptyReport(){
 return {status:'not_collected',providerRequests:0,candidates:0,notConsulted:0,notPermitted:0,sourceRequests:0,
  budgetSkipped:0,unavailable:0,unobserved:0,observations:0,ingestion:null};
}
function scopedJobs(snapshot,raw,policy,clock,report){
 const urls=nativePublicPlaceSourceUrls(snapshot,raw),consulted=consultedUrls(raw),jobs=[];
 report.candidates=urls.length;
 for(const url of urls){
  if(!consulted.has(url)){report.notConsulted++;continue}
  const policyId=publicIndexSourcePolicy(url,policy,clock());
  if(!policyId){report.notPermitted++;continue}
  jobs.push({url,policyId});
 }
 return jobs;
}
async function observe(job,{policy,clock,fetchPage,remaining}){
 try{
  if(publicIndexSourcePolicy(job.url,policy,clock())!==job.policyId)return {status:'notPermitted'};
  const page=await fetchPage(job.url,{hosts:new Set([new URL(job.url).hostname]),timeoutMs:Math.min(12000,remaining)});
  if(page?.url!==job.url)return {status:'unavailable'};
  const row=readPublicVenueObservation(page,{policy,policyId:job.policyId,now:clock()});
  return row?{status:'observed',row}:{status:'unobserved'};
 }catch{return {status:'unavailable'}}
}

// Call only from a trusted server job after a receipt-bound raw answer has
// been verified. A result or an openable trip does not require this job.
export async function collectTravelerAnswerPublicPlaces({snapshot,raw,policy,libraryIndex,fetchPage=fetchPublicPage,
 clock=Date.now,maxPages=DEFAULT_SOURCE_REQUESTS}={}){
 const report=emptyReport();
 if(!libraryIndex||typeof fetchPage!=='function')return report;
 let jobs,deadline,sourcePolicy;
 try{
  sourcePolicy=structuredClone(policy);
  deadline=clock()+inspectionDeadlineMs(DEFAULT_SOURCE_REQUESTS,{},'inspect_primary');
  jobs=scopedJobs(snapshot,raw,sourcePolicy,clock,report);
 }catch{return report}
 const limit=Number.isSafeInteger(maxPages)?Math.min(MAX_SOURCE_REQUESTS,Math.max(0,maxPages)):0;
 const observations=[];
 for(const job of jobs){
  const remaining=deadline-clock();
  if(report.sourceRequests>=limit||remaining<=0){report.budgetSkipped++;continue}
  const result=await observe(job,{policy:sourcePolicy,clock,fetchPage,remaining});
  if(result.status!=='notPermitted')report.sourceRequests++;
  if(result.status==='observed')observations.push(result.row);
  else report[result.status]++;
 }
 report.observations=observations.length;
 report.ingestion=ingestTravelerAnswerPublicPlaces({snapshot,raw,publicPlaceObservations:observations,libraryIndex});
 report.status='collected';
 return report;
}
