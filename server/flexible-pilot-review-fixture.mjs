// Fixed, offline review fixture for the existing Chromium acceptance harness.
// Never read .env or real provider credentials. Disposable directory/ledger.
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openUsageLedger} from './provider-usage.mjs';
import {flexiblePilotRequestPlan,flexiblePilotBudgetQuote} from './flexible-pilot-admission.mjs';
import {createFlexiblePilotWebReviewServer} from './flexible-pilot-web-review.mjs';

export function createFlexiblePilotReviewFixture(){
 const directory=mkdtempSync(join(tmpdir(),'rihla-public-review-'));
 let ledger,fixture;
 try{
  const model='fixture-pinned-model';
  const env={RIHLA_FLEXIBLE_PILOT_ENABLED:'1',RIHLA_FLEXIBLE_PILOT_DIR:directory,
   RIHLA_PLAN_MODEL:model,OPENAI_API_KEY:'synthetic-review-not-a-provider-key',RIHLA_OPENAI_DAILY_LIMIT:'1',
   RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:{inputUsdPerMillion:5,cachedUsdPerMillion:1,
    outputUsdPerMillion:15,searchUsdPerCall:.01}})};
  const plan=flexiblePilotRequestPlan(env),{model:claims}=JSON.parse(readFileSync(new URL('./fixtures/unified-v28-device.json',import.meta.url),'utf8'));
  const rateCard={model,serviceTier:'default',requestFingerprint:plan.requestFingerprint,
   inputBoundKind:'aggregate_billable_input_including_search',billingBoundRef:'synthetic-review-not-provider-evidence',
   pricingRef:'synthetic-review-rates',reviewRef:'synthetic-review-only',maxBillableInputTokens:200000,
   maxBillableOutputTokens:88000,maxBillableSearchCalls:56,worstInputMicrosPerMillion:5000000,
   outputMicrosPerMillion:15000000,searchMicrosPerCall:10000,additionalMicros:100000};
  const quote=flexiblePilotBudgetQuote(env,rateCard);
  const approval={approvedMicros:quote.reservedMicros,quoteFingerprint:quote.quoteFingerprint,
   ownerRef:'synthetic-review-not-owner-approval',webReviewRef:'synthetic-review-not-live-approval'};
  ledger=openUsageLedger(join(directory,'review-usage.sqlite'));
  let calls=0;
  const fetcher=async()=>{calls++;return {ok:true,json:async()=>({model,status:'completed',
   output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(claims)}]}],
   usage:{input_tokens:1000,output_tokens:500,input_tokens_details:{cached_tokens:0},output_tokens_details:{reasoning_tokens:50}}})}};
  fixture=createFlexiblePilotWebReviewServer({env,rateCard,approval,ledger,fetcher});
  const close=fixture.cleanup;let cleaned=false;
  function cleanup(){
   if(cleaned){return}
   cleaned=true;close();ledger.close();rmSync(directory,{recursive:true,force:true});
  }
  fixture.server.on('close',cleanup);
  return {...fixture,cleanup,calls:()=>calls};
 }catch(error){fixture?.cleanup();ledger?.close();rmSync(directory,{recursive:true,force:true});throw error}
}
