// Read-only comparison against published Standard prices, not a billing
// ledger, grant calculation or evidence that a visible search was charged.
// Sources (checked 2026-12-27):
// https://developers.openai.com/api/docs/pricing
// https://developers.openai.com/api/docs/guides/prompt-caching
const model='gpt-6.2-sol';
const rateVersion='2026-12-27';
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const amount=(input,cached,output,search,rate)=>
 (input*rate.input+cached*rate.cached+output*rate.output)/1000000+search*0.01;

function contextRate(input){
 return input<=272000?{context:'short',input:2,cached:0.1,output:10}:
  {context:'long',input:4,cached:0.2,output:15};
}
function standardTier(request,response){
 const standard=value=>value==null||['default','auto','standard'].includes(value);
 return standard(request.service_tier)&&standard(response.service_tier)&&request.background!==true;
}
function defaultLifetime(request){
 // Current operator inputs are JSON strings. Do not assume a single
 // lifetime for structured input with explicit per-breakpoint overrides.
 if(typeof request.input!=='string'||request.prompt_cache_retention!=null)return null;
 const ttl=request.prompt_cache_options?.ttl??'30m';
 return ['30m','12h'].includes(ttl)?ttl:null;
}
function counts(response){
 const u=response.usage,d=u?.input_tokens_details;
 const input=count(u?.input_tokens),cached=count(d?.cached_tokens),output=count(u?.output_tokens);
 if(input===null||cached===null||output===null||cached>input||!Array.isArray(response.output))return null;
 const write=count(d?.cache_write_tokens),split=d?.cache_write_tokens_details;
 if(d?.cache_write_tokens!=null&&write===null||write!==null&&write>input-cached)return null;
 return {input,cached,output,write,split,search:response.output.filter(item=>item?.type==='web_search_call').length};
}
function writeRange(metrics,request,rate){
 const {input,cached,write,split}=metrics;
 if(split!=null){
  const short=count(split.ttl_30m_tokens),long=count(split.ttl_12h_tokens);
  if(short===null||long===null||write===null||short+long!==write)return null;
  // The base amount already includes ordinary pricing for every non-read
  // token. Replace that share by adding only the difference in rates.
  const extra=rate.input*(short*0.25+long*1.5)/1000000;
  return {min:extra,max:extra,ttl30mTokens:short,ttl12hTokens:long};
 }
 if(write===0)return {min:0,max:0,ttl30mTokens:0,ttl12hTokens:0};
 const ttl=defaultLifetime(request);
 if(ttl===null)return null;
 const extraFactor=ttl==='30m'?0.25:1.5;
 const perToken=rate.input*extraFactor/1000000;
 return {min:(write??0)*perToken,max:(write??(input-cached))*perToken,
  ttl30mTokens:ttl==='30m'?write:0,ttl12hTokens:ttl==='12h'?write:0};
}
const usd=v=>Math.round(v*100000000)/100000000;
function unavailable(status){return {status,estimatedUsd:null,minUsd:null,maxUsd:null,notInvoice:true}}

// This is deliberately scoped to archived Sol operator responses, not the
// live metering path. The amount excludes account-specific pricing, tax,
// and tool charges not observed in the response. It never releases a hold.
export function summarizeSolCost(request,response,{synthetic=false}={}){
 if(synthetic)return unavailable('synthetic_not_billed');
 if(!response)return unavailable('response_unavailable');
 if(request?.model!==model||response.model!==model)return unavailable('unsupported_model');
 if(!standardTier(request,response)||!Array.isArray(request.tools)||request.tools.some(tool=>tool?.type!=='web_search'))
  return unavailable('unsupported_pricing_context');
 const metrics=counts(response);
 if(!metrics)return unavailable('usage_unavailable');
 const rate=contextRate(metrics.input),writes=writeRange(metrics,request,rate);
 if(!writes)return unavailable('cache_usage_unavailable');
 const base=amount(metrics.input-metrics.cached,metrics.cached,metrics.output,metrics.search,rate);
 const minUsd=usd(base+writes.min),maxUsd=usd(base+writes.max),exact=minUsd===maxUsd;
 return {status:exact?'estimated':'range',basis:'published_standard_rates_visible_search_not_invoice',
  rateVersion,model,currency:'USD',notInvoice:true,context:rate.context,
  serviceTierBasis:['default','standard'].includes(response.service_tier)?'reported_standard':'assumed_standard',
  inputTokens:metrics.input,cachedTokens:metrics.cached,cacheWriteTokens:metrics.write,
  cacheWrite30mTokens:writes.ttl30mTokens,cacheWrite12hTokens:writes.ttl12hTokens,
  outputTokens:metrics.output,visibleSearchCalls:metrics.search,
  estimatedUsd:exact?minUsd:null,minUsd,maxUsd};
}
