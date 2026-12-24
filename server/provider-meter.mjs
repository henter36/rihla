import {calibrationHoldMs} from './reference-whole-pilot-selection.mjs';
import {observeProvider} from './operations.mjs';
// Only in-flight duplicate suppression. Never cache or share provider data.
import {dailyLimit,openUsageLedger,usagePath} from './provider-usage.mjs';
const fail=code=>Object.assign(Error(code),{code});
const count=v=>Number.isSafeInteger(v)&&v>=0&&v<=1000000000?v:null;
const rate=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=100000;
export function openAIRate(env,model){
 const raw=env.RIHLA_OPENAI_RATES_JSON;
 if(raw===undefined||raw==='')return null;
 let p;try{p=JSON.parse(raw)}catch{throw fail('USAGE_RATE_CONFIG_INVALID')}
 if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).length>50)throw fail('USAGE_RATE_CONFIG_INVALID');
 const keys=['inputUsdPerMillion','cachedUsdPerMillion','outputUsdPerMillion','searchUsdPerCall'];
 for(const r of Object.values(p))if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).some(k=>!keys.includes(k))||keys.some(k=>!rate(r[k])))throw fail('USAGE_RATE_CONFIG_INVALID');
 return Object.hasOwn(p,model)?p[model]:null;
}
export function reportedOpenAIUsage(raw,rates,operation){
 const u=raw?.usage;
 const inputTokens=count(u?.input_tokens),outputTokens=count(u?.output_tokens),cached=count(u?.input_tokens_details?.cached_tokens),reasoning=count(u?.output_tokens_details?.reasoning_tokens);
 const cachedTokens=inputTokens!==null&&cached!==null&&cached<=inputTokens?cached:null;
 const reasoningTokens=outputTokens!==null&&reasoning!==null&&reasoning<=outputTokens?reasoning:null;
 // Counts visible tool calls, not an invoice or proof of billable searches.
 const searchCalls=Array.isArray(raw?.output)?raw.output.filter(x=>x?.type==='web_search_call').length:operation==='extraction'?0:null;
 const estimatedUsd=rates&&inputTokens!==null&&outputTokens!==null&&cachedTokens!==null&&searchCalls!==null
  ?((inputTokens-cachedTokens)*rates.inputUsdPerMillion+cachedTokens*rates.cachedUsdPerMillion+outputTokens*rates.outputUsdPerMillion)/1000000+searchCalls*rates.searchUsdPerCall:null;
 return {inputTokens,cachedTokens,outputTokens,reasoningTokens,searchCalls,estimatedUsd};
}
export async function meterProviderCall(provider,operation,options={},invoke){
 return observeProvider(provider,operation,options,()=>metered(provider,operation,options,invoke));
}
async function metered(provider,operation,{env=process.env,fetcher=fetch,ledger,descriptor,model,clock=Date.now,holdMs,onMeterAttempt}={},invoke){
 // Test transports are never metered unless a ledger is explicitly injected.
 if(!ledger&&fetcher!==globalThis.fetch)return invoke();
 if(typeof descriptor!=='string'||!descriptor||descriptor.length>4000000)throw fail('USAGE_DESCRIPTOR_INVALID');
 const limit=dailyLimit(provider,env);
 if(!limit)throw fail('PROVIDER_DAILY_LIMIT_DISABLED');
 const rates=provider==='openai'?openAIRate(env,model):null;
 const owned=!ledger,l=ledger??openUsageLedger(usagePath(env));
 try{
  const hold=provider==='openai'?(holdMs??calibrationHoldMs(env)):undefined;
  const started=l.reserve(provider,operation,limit,clock(),descriptor,hold);
  let raw;
  try{onMeterAttempt?.(started.attemptId);raw=await invoke();}catch(e){
   // A failed/ambiguous HTTP call remains charged against the request cap.
   // A ledger failure is surfaced and is never an automatic retry.
   l.finish(started.attemptId,'failed',{},clock());throw e;
  }
  l.finish(started.attemptId,'response',provider==='openai'?reportedOpenAIUsage(raw,rates,operation):{},clock());
  return raw;
 }finally{if(owned)l.close();}
}
