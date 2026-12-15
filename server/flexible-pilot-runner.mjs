// Operator-only public-case pilot runner. Not registered in HTTP or the
// production server. No live execution until the reviewed bound, approval,
// web review and explicit operator configuration all exist.
import {writeFileSync,realpathSync,statSync,existsSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {performance} from 'node:perf_hooks';
import {flexiblePilotBudgetQuote,flexiblePilotRequestPlan,reserveFlexiblePilotBudget,assertFlexiblePilotApproval} from './flexible-pilot-admission.mjs';
import {flexiblePilotReport} from './flexible-plan-pilot-report.mjs';
import {meterProviderCall,openAIRate} from './provider-meter.mjs';
import {dailyLimit} from './provider-usage.mjs';
import {REFERENCE_PILOT_TIMEOUT_MS} from './reference-plan-budget.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const endpoint='https://api.openai.com/v1/responses';
const configured=x=>typeof x==='string'&&x.trim().length>0;
export function flexiblePilotDirectory(env){
 const path=env.RIHLA_FLEXIBLE_PILOT_DIR;
 if(typeof path!=='string'||!isAbsolute(path)){throw fail('PILOT_RESERVATION_DIRECTORY_REQUIRED')}
 const directory=realpathSync(path),info=statSync(directory);
 if(!info.isDirectory()||(info.mode&0o077)!==0||
  (typeof process.getuid==='function'&&info.uid!==process.getuid())){
  throw fail('PILOT_PRIVATE_DIRECTORY_REQUIRED');
 }
 return directory;
}
function checkConfiguration(env,fetcher,ledger){
 if(env.RIHLA_FLEXIBLE_PILOT_ENABLED!=='1'||!configured(env.OPENAI_API_KEY)||
  dailyLimit('openai',env)===0||typeof fetcher!=='function'||
  (fetcher!==globalThis.fetch&&!ledger)||(fetcher===globalThis.fetch&&ledger!==undefined)){
  throw fail('PILOT_EXECUTION_CONFIGURATION_REQUIRED');
 }
 return flexiblePilotDirectory(env);
}
function checkRates(env,quote){
 const c=quote.card,rates=openAIRate(env,c.model);
 if(!rates||Math.ceil(Math.max(rates.inputUsdPerMillion,rates.cachedUsdPerMillion)*1e6)>c.worstInputMicrosPerMillion||
  Math.ceil(rates.outputUsdPerMillion*1e6)>c.outputMicrosPerMillion||
  Math.ceil(rates.searchUsdPerCall*1e6)>c.searchMicrosPerCall){
  throw fail('PILOT_RATE_BOUND_MISMATCH');
 }
}
// Read-only startup gate. No usage ledger, reservation, or provider request.
export function inspectFlexiblePublicPilotAdmission({env,rateCard,approval}){
 const directory=checkConfiguration(env,globalThis.fetch,undefined);
 const quote=flexiblePilotBudgetQuote(env,rateCard);
 checkRates(env,quote);
 assertFlexiblePilotApproval(quote,approval);
 return {directory,quote};
}
function budgetObservation(report,card){
 const {inputTokens,outputTokens,searchCalls}=report.usage;
 if(report.reportedModel!==card.model)return 'reported_model_mismatch';
 if([inputTokens,outputTokens,searchCalls].some(n=>n===null))return 'reported_usage_incomplete';
 if(inputTokens>card.maxBillableInputTokens||outputTokens>card.maxBillableOutputTokens||
  searchCalls>card.maxBillableSearchCalls)return 'reported_usage_exceeds_reviewed_bound';
 return 'reported_usage_within_reviewed_bound';
}
async function readResponse(fetcher,options,markAttempt){
 markAttempt();
 const res=await fetcher(endpoint,{...options,redirect:'error',signal:AbortSignal.timeout(REFERENCE_PILOT_TIMEOUT_MS)});
 if(!res.ok){throw fail('PILOT_PROVIDER_RESPONSE_ERROR')}
 return res.json();
}
// The caller must resolve the fixed public input independently. It cannot
// send a model, instructions, arbitrary body or budget from the browser.
export async function runFlexiblePublicPilot({env=process.env,rateCard,approval,modelInput,attemptBinding=null,fetcher=globalThis.fetch,ledger}={}){
 const frozenEnv={...env},directory=checkConfiguration(frozenEnv,fetcher,ledger);
 const plan=flexiblePilotRequestPlan(frozenEnv);
 if(!isDeepStrictEqual(modelInput,JSON.parse(plan.body.input))){throw fail('PILOT_PUBLIC_CONTEXT_MISMATCH')}
 const quote=flexiblePilotBudgetQuote(frozenEnv,rateCard);
 checkRates(frozenEnv,quote);
 const path=join(directory,plan.caseId+'.report.json');
 if(existsSync(path)){throw fail('PILOT_ATTEMPT_ALREADY_RESERVED')}
 const reservation=reserveFlexiblePilotBudget({env:frozenEnv,rateCard:quote.card,approval,directory,attemptBinding});
 const options={method:'POST',headers:{Authorization:'Bearer '+frozenEnv.OPENAI_API_KEY,
  'Content-Type':'application/json'},body:JSON.stringify(plan.body)};
 const native=fetcher===globalThis.fetch,start=performance.now();
 let attempted=false,report;
 try{
  const raw=await meterProviderCall('openai','discovery',{env:frozenEnv,fetcher,ledger,model:plan.body.model,
   descriptor:JSON.stringify([endpoint,options.headers,options.body])},()=>readResponse(fetcher,options,()=>{attempted=true}));
  const measured=flexiblePilotReport({identity:plan.identity,raw},{env:frozenEnv,elapsedMs:Math.round(performance.now()-start)});
  const observed=budgetObservation(measured,quote.card);
  report={...measured,status:observed==='reported_usage_within_reviewed_bound'?'response_review_pending':'billing_review_required',
   budgetObservation:observed,transportAttempted:attempted,networkExecuted:native?null:false};
 }catch{
  // No retry, no raw exception, no reclassification as zero spend. The
  // reservation remains even if the provider ledger refused the dispatch.
  report={caseId:plan.caseId,identity:plan.identity,status:attempted?'failed_or_unknown':'dispatch_not_attempted',
   result:'unavailable',elapsedMs:Math.round(performance.now()-start),transportAttempted:attempted,
   networkExecuted:native&&attempted?null:false,usage:null,outcome:null,modelClaims:null,
   evidenceStatus:'unverified',independentReview:'pending',bookingExecuted:false};
 }
 const result={...report,reservation,transport:native?'provider':'injected_test',
  providerInvoiceGuaranteed:false,automaticRetry:false};
 // Raw response is never written. Failure to persist cannot allow another
 // dispatch: the exclusive reservation was fsynced before the call.
 writeFileSync(path,JSON.stringify(result,null,2),{flag:'wx',mode:0o600,flush:true});
 return result;
}
