// Operator-only, one public Madrid case. Never invoked by CI or the app.
import {mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {normalizeGeneration} from '../server/itinerary-planner.mjs';
import {journeyPolicyFingerprint} from '../server/generation-journey-policy.mjs';
import {modelJourneyBudget} from '../server/research-model-budget.mjs';
import {dailyLimit,openUsageLedger,usagePath} from '../server/provider-usage.mjs';
import {openAIRate} from '../server/provider-meter.mjs';
import {pilotBudgetConfig,pilotRequestEnvelope,openPilotBudget} from '../server/research-v3-pilot-budget.mjs';
import {pilotDraftReport,pilotFailureDiagnostics} from '../server/research-v3-pilot-report.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {createMeteredV3JourneyServices} from '../server/research-model-first-pilot.mjs';

const usage='Usage: node --env-file-if-exists=.env scripts/research-v3-pilot.mjs --plan|--approved-live ID YYYY-MM-DD';
const envKeys=['OPENAI_API_KEY','OPENAI_MODEL','RIHLA_OPENAI_DAILY_LIMIT','RIHLA_OPENAI_RATES_JSON','RIHLA_GENERATION_HOSTS','RIHLA_GENERATION_SOURCE_REGISTRY_FILE','RIHLA_USAGE_DB','RIHLA_PILOT_USD_CAP','RIHLA_PILOT_INPUT_TOKEN_BOUND'];
const env=Object.freeze({...Object.fromEntries(envKeys.map(k=>[k,process.env[k]])),RIHLA_GENERATION_ENABLED:'1'});
const [flag,id,date,...extra]=process.argv.slice(2);
const print=x=>console.log(JSON.stringify(x,null,2));
const refuse=code=>Object.assign(new Error(code),{code});
function publicCase(){
 const input={requestId:randomUUID(),destination:'Madrid',destinationCity:'Madrid',destinationCountry:'Spain',startDate:date,endDate:date,planning:{basePlace:'Puerta del Sol',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},consent:true};
 const normalized=normalizeGeneration(input);
 const hosts=(env.RIHLA_GENERATION_HOSTS??'').split(',').map(s=>s.trim()).filter(Boolean);
 if(!env.OPENAI_MODEL?.trim())throw refuse('PILOT_MODEL_REQUIRED');
 journeyPolicyFingerprint({input:normalized.discoveryInput,hosts});
 const limit=dailyLimit('openai',env),rates=openAIRate(env,env.OPENAI_MODEL);
 return {input,plan:{destination:input.destination,date,model:env.OPENAI_MODEL,hosts,modelBudget:modelJourneyBudget('legacy'),dailyAttemptLimit:limit,ratesConfigured:rates!==null,rates:rates??null,notFinancialCap:true,pilotUsdCap:env.RIHLA_PILOT_USD_CAP??null,inputTokenBound:env.RIHLA_PILOT_INPUT_TOKEN_BOUND??null,consultedSourceFallback:true,discoveryReaderHostHints:true,routeReviewIncluded:false,approvalIncluded:false}};
}
function trackedLedger(ledger,budget,config,model){
 const attempts=new Map();
 return {adapter:{
  reserve(...args){
   const envelope=pilotRequestEnvelope(args[4],model,config);
   const budgetId=budget.reserve(envelope);
   const row=ledger.reserve(...args);
   attempts.set(row.attemptId,{operation:row.operation,outcome:'pending',budgetId,envelope});
   return row;
  },
  finish(attemptId,outcome,metrics,now){
   ledger.finish(attemptId,outcome,metrics,now);
   const row=attempts.get(attemptId);
   Object.assign(row,{outcome,...metrics});
   budget.finish(row.budgetId,row.envelope,outcome,metrics);
  }
 },report:()=>[...attempts.values()].map(({budgetId,envelope,...row})=>row)};
}
async function execute(input,plan){
 if(!env.OPENAI_API_KEY?.trim())throw refuse('PILOT_KEY_REQUIRED');
 if(!plan.dailyAttemptLimit)throw refuse('PROVIDER_DAILY_LIMIT_DISABLED');
 // Project-wide usage database: never reset a quota with a new pilot folder.
 const config=pilotBudgetConfig(env,plan.rates);
 const ledger=openUsageLedger(usagePath(env));
 let store,tracker,budget;
 const started=Date.now();
 try{
  budget=openPilotBudget(usagePath(env),config);
  const quota=ledger.status(env).providers.find(p=>p.provider==='openai');
  if(!quota.remaining)throw refuse('PROVIDER_DAILY_LIMIT_REACHED');
  const root=resolve('.rihla-research/v3-pilots'),folder=join(root,id);
  mkdirSync(root,{recursive:true,mode:0o700});
  mkdirSync(folder,{mode:0o700}); // Exclusive: no automatic resume/retry.
  const openStore=()=>openOwnedStore(join(folder,'journey.sqlite'),{ownerId:'public-v3-pilot'});
  store=openStore();
  tracker=trackedLedger(ledger,budget,config,plan.model);
  const transport=(url,options)=>{
   if(url!=='https://api.openai.com/v1/responses'||options?.method!=='POST'||options.redirect!=='error')throw refuse('PILOT_TRANSPORT_REJECTED');
   return fetch(url,options);
  };
  const coordinator=()=>createItineraryGeneration({store,env,durableDrafts:true,fencedRecovery:true,researchStrategy:'model_first',modelFirstVersion:3,consultedSourceFallback:true,modelBudgetProfile:'legacy',journeyServices:createMeteredV3JourneyServices({ledger:tracker.adapter,fetcher:transport}),focusedResearch:null});
  const generation=coordinator();
  generation.acceptQueued(input);
  const draft=await generation.runQueued(input.requestId);
  if(!draft)throw refuse('PILOT_DRAFT_UNAVAILABLE');
  const usageBefore=structuredClone(tracker.report());
  store.close();store=undefined;store=openStore();
  const reopened=coordinator().read(input.requestId);
  const restoration={sameTrip:isDeepStrictEqual(draft.trip,reopened.trip),sameUsage:isDeepStrictEqual(usageBefore,tracker.report())};
  print({status:'draft_ready',plan,requestId:input.requestId,elapsedMs:Date.now()-started,usage:tracker.report(),financialBudget:budget.report(),restoration,...pilotDraftReport(store,input.requestId,reopened),canApprove:false,bookingExecuted:false,note:'Live research draft only. Routes, final approval and availability are not verified. Usage costs are estimates, not invoices.'});
  if(!restoration.sameTrip||!restoration.sameUsage)process.exitCode=1;
 }catch(e){
  print({status:'failed',requestId:input.requestId,elapsedMs:Date.now()-started,usage:tracker?.report()??[],financialBudget:budget?.report()??null,researchDiagnostics:pilotFailureDiagnostics(e),code:typeof e?.code==='string'&&/^[A-Z_]+$/.test(e.code)?e.code:'PILOT_FAILED',retryAutomatically:false});
  process.exitCode=1;
 }finally{try{store?.close()}finally{try{budget?.close()}finally{ledger.close()}}}
}
try{
 if(!['--plan','--approved-live'].includes(flag)||! /^[A-Za-z0-9_-]{1,64}$/.test(id??'')||extra.length||!date)throw refuse('PILOT_ARGUMENTS_INVALID');
 const {input,plan}=publicCase();
 if(flag==='--plan')print({status:'plan_only',...plan});
 else await execute(input,plan);
}catch(e){console.error(typeof e?.code==='string'&&/^[A-Z_]+$/.test(e.code)?e.code:'PILOT_FAILED',usage);process.exitCode=1}
